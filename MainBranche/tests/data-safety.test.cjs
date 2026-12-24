'use strict';

// 在 xiahua-desktop 下运行 npm test。断言描述应保证的数据安全行为，失败代表需要核查。
// 仅使用当前仓库已安装的模块。所有样本、索引、个人目录、备份均在本次临时目录内。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { join } = path;
const { desktop, plugins, tables, tmp, folder, data, cache } = require('./test-env.cjs');
const ExcelJS = require(join(desktop, 'node_modules', 'exceljs'));
const { CrossTableIndexEngine } = require(join(tables, 'table-index.ts'));
const { SafeTableEditorService } = require(join(tables, 'table-editor-service.ts'));
const { readTableMatrices } = require(join(tables, 'spreadsheet-loader.ts'));
const { readTableFile, saveTableFile } = require(join(desktop, 'tables-backend', 'workbook-io.js'));
const { XiaHuaKnowledgeStore } = require(join(plugins, 'xiahua-knowledge', 'kb-store.ts'));
const index = new CrossTableIndexEngine(cache);
const editor = new SafeTableEditorService(cache, index);
const sheet = 'Data';
const name = 'Game.xlsx';
const header = ['ID', 'Cost'];
const items = [[1001, 10], [1002, 20], [1003, 30], [1004, 40]];
const sameTime = Date.UTC(2026, 0, 1);

async function createFile(id, rows) {
  const file = join(folder(id), name);
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet(sheet);
  rows.forEach((row, i) => { if (row) ws.getRow(i + 1).values = row; });
  await book.xlsx.writeFile(file);
  return file;
}
async function readSheet(file) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  return book.worksheets[0];
}
async function applyEdit(file, options) {
  const dir = path.dirname(file);
  const table = path.basename(file);
  await index.inspectSchema(dir, table);
  const result = await editor.applyEdit(dir, { table, ...options });
  assert.ok(result.ok, result.message);
  return result;
}
function setTime(file, ms) {
  fs.utimesSync(file, new Date(ms), new Date(ms));
}

// 验证写后真实文件，不能仅相信成功响应或变更摘要。
for (const op of ['连续行追加', '空行后追加', '空行后复制']) {
  test(op + '应保留原末行并新增一条记录', async () => {
    const rows = [header, ...items];
    if (op !== '连续行追加') rows.splice(2, 0, null);
    const file = await createFile(op, rows);
    const record = { ID: 1005, Cost: 50 };
    await applyEdit(file, op.endsWith('复制')
      ? { cloneRows: [{ templatePrimaryKey: '1001', overrides: record }] }
      : { appendRows: [record] });
    const ws = await readSheet(file);
    assert.deepEqual(ws.getColumn(1).values.filter(Number.isInteger), [1001,1002,1003,1004,1005]);
  });
}
test('空列后面的字段仍可读', async () => {
  const file = await createFile('gap-column', [['ID', null, 'Cost'], [1001, null, 80]]);
  const [matrix] = await readTableMatrices(file);
  assert.equal(matrix.rows[1][2], '80');
});
test('int64 外键以字符串提交后逐位保持一致', async () => {
  const file = join(folder('int64'), 'Game.csv');
  fs.writeFileSync(file, 'ID,RefID\nint32,int64\n1001,9007199254740992\n1002,1001');
  await applyEdit(file, { updates: [{ primaryKey: '1002', set: { RefID: '9007199254740993' } }] });
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1), '1002,9007199254740993');
});
test('更改忽略规则后，默认查表和写表应命中同一个 Sheet', async () => {
  const dir = folder('sheet-default');
  const book = new ExcelJS.Workbook();
  for (const key of ['Notes', sheet]) book.addWorksheet(key).addRows([header, ...items]);
  await book.xlsx.writeFile(join(dir, name));
  await index.queryRows(dir, name);
  const ignoredKeywords = ['Notes'];
  const read = await index.queryRows(dir, name, { ignoredKeywords });
  const edit = await editor.applyEdit(dir, {
    table: name, updates: [{ primaryKey: '1001', set: { Cost: 65 } }],
  }, ignoredKeywords);
  assert.equal(edit.ok, true);
  assert.deepEqual([read.sheet, edit.sheet], [sheet, sheet]);
});

// 磁盘文件变化后允许安全合并或拒写，不能改到另一个 ID。
for (const kind of ['同格冲突', '不同格合并', '外部排序']) {
  test(kind + '不能覆盖其他修改或改错记录', async () => {
    const file = await createFile(kind, [header, [1001,10], [1002,10]]);
    const base = await readTableFile(file);
    const view = structuredClone(base.workbookData);
    view.sheets[view.sheetOrder[0]].cellData[1][1].v = 22;
    const ws = await readSheet(file);
    if (kind === '外部排序') {
      ws.getCell('A2').value = 1002;
      ws.getCell('A3').value = 1001;
    } else {
      ws.getCell(kind === '同格冲突' ? 'B2' : 'B3').value = 17;
    }
    await ws.workbook.xlsx.writeFile(file);
    setTime(file, base.mtimeMs + 5000);
    const result = await saveTableFile(file, view, {
      baseWorkbookData: base.workbookData, expectedMtimeMs: base.mtimeMs,
      tablesCacheDir: cache, backupsDir: join(cache,'backups'),
    });
    const saved = await readSheet(file);
    const cell = addr => saved.getCell(addr).value;
    if (kind === '同格冲突') {
      assert.equal(result.conflict, 'CELL_CONFLICT');
      assert.equal(cell('B2'), 17);
    } else if (kind === '不同格合并') {
      assert.equal(result.ok, true);
      assert.deepEqual([cell('B2'), cell('B3')], [22,17]);
    } else {
      assert.deepEqual([cell('A2'), cell('B2')], [1002,10]);
      if (result.ok) assert.equal(cell('B3'), 22);
    }
  });
}
for (const kind of ['排序', '公式', '相同时间戳']) {
  test('撤回 · ' + kind + '场景应保留后续修改和原始类型，或明确拒绝', async () => {
    const original = kind === '公式' ? { formula: '5*2', result: 10 } : 10;
    const file = await createFile('undo-' + kind, [header, [1001,original], [1002,20]]);
    const change = await applyEdit(file, { updates: [{ primaryKey: '1001', set: { Cost: 20 } }] });
    const ws = await readSheet(file);
    if (kind === '排序') {
      ws.getCell('A2').value = 1002;
      ws.getCell('A3').value = 1001;
    } else ws.getCell('B3').value = 35;
    await ws.workbook.xlsx.writeFile(file);
    setTime(file, change.newMtimeMs + (kind === '相同时间戳' ? 0 : 5000));
    const reverted = await editor.revertEdit(change.editId);
    const saved = await readSheet(file);
    if (kind === '排序') {
      assert.equal(saved.getCell('B2').value, 20);
      if (reverted.ok) assert.equal(saved.getCell('B3').value, 10);
    } else {
      assert.equal(saved.getCell('B3').value, 35);
      if (kind === '公式' && reverted.ok) assert.equal(saved.getCell('B2').formula, '5*2');
    }
  });
}

test('挂载目录内未显示的非文档资产不应随知识库目录被删除', () => {
  const root = folder('branch-files');
  const child = folder('branch-files/Rules');
  const other = join(child, 'Numbers.xlsx');
  fs.writeFileSync(other, 'dummy');
  fs.writeFileSync(join(child, 'Guide.md'), 'guide');
  const store = new XiaHuaKnowledgeStore({ getActiveProfile: () => ({ id:'sample', knowledgeFolder:root }) });
  assert.equal(store.getSnapshot().activeProfile.knowledgeFolder, root);
  assert.ok(child.startsWith(tmp + path.sep));
  assert.equal(store.getSnapshot().activeProfile.projectReadonly, true);
  store.setProjectReadonly(false);
  assert.equal(store.deleteEntry('project/Rules').deleted, '');
  assert.ok(fs.existsSync(join(child, 'Guide.md')));
  assert.equal(fs.existsSync(other), true);
});
test('导入同名文件不能覆盖知识库总入口', () => {
  const store = new XiaHuaKnowledgeStore({ getActiveProfile: () => null });
  const entry = join(data, 'knowledge', 'INDEX.md');
  const before = fs.readFileSync(entry, 'utf8');
  store.importUploadedFiles('personal', [{ relPath:'INDEX.md', content:'imported' }]);
  assert.equal(fs.readFileSync(entry, 'utf8') === before, true);
});
test('分支同名、同大小、同时间文档不应复用另一分支的搜索结果', () => {
  let key = 'A';
  for (const [id, word] of [['A','redtiger'],['B','bluebird']]) {
    const file = join(folder(id), 'Guide.md');
    fs.writeFileSync(file, '# Guide\n\n' + word);
    setTime(file, sameTime);
  }
  const store = new XiaHuaKnowledgeStore({ getActiveProfile: () => ({ id:key, knowledgeFolder:join(tmp,key) }) });
  const hits = term => store.searchDocuments(term, {scope:'project'}).hits.length;
  assert.ok(hits('redtiger') > 0);
  key = 'B';
  assert.equal(hits('redtiger'), 0);
  assert.ok(hits('bluebird') > 0);
});

test('没有本会话的读记录时，其他分支同时间的表也不能写', async () => {
  const a = await createFile('first', [header, ...items]);
  const b = await createFile('second', [header, ...items]);
  [a,b].forEach(file => setTime(file, sameTime));
  const read = await index.queryRows(path.dirname(a), name, {sessionId:'branches'});
  const result = await editor.applyEdit(path.dirname(b), {
    table:name, sessionId:'branches', expectedMtimeMs:read.fileMtimeMs,
    updates:[{primaryKey:1001,set:{Cost:99}}],
  });
  assert.equal(result.conflict, 'UNREAD_BASELINE');
  assert.equal((await readSheet(b)).getCell('B2').value, 10);
});
test('同名子目录、重复主键和矛盾条件需要消歧', async () => {
  const file = await createFile('ambiguous/a', [header, ...items]);
  await createFile('ambiguous/b', [header, ...items]);
  await assert.rejects(index.queryRows(path.dirname(path.dirname(file)), name), /多张|歧义/);
  await assert.rejects(applyEdit(file,{updates:[{row:2,primaryKey:1002,set:{Cost:55}}]}), /定位|不一致|条件/);
  const duplicated = await createFile('duplicate', [header,...items,items[0]]);
  await assert.rejects(applyEdit(duplicated,{updates:[{primaryKey:1001,set:{Cost:55}}]}), /主键/);
});
test('工作表解析失败后不允许复用旧索引', async () => {
  const file = await createFile('broken', [header, ...items]);
  await index.queryRows(path.dirname(file),name);
  fs.writeFileSync(file, 'not a workbook');
  await assert.rejects(index.queryRows(path.dirname(file),name));
});
test('手动保存应保留未改的 CSV 原文和文件尾换行', async () => {
  const file = join(folder('text'), 'Numbers.csv');
  const raw = '\uFEFFID,Value,Desc\n1001,1.234567890123456789,a\n1002,2.000,b\n';
  fs.writeFileSync(file, raw);
  const base = await readTableFile(file);
  const doc = structuredClone(base.workbookData);
  doc.sheets[doc.sheetOrder[0]].cellData[2][2].v = 'c';
  const saved = await saveTableFile(file, doc, {
    baseWorkbookData:base.workbookData, expectedMtimeMs:base.mtimeMs,
    tablesCacheDir:cache, backupsDir:join(cache,'backups'),
  });
  assert.ok(saved.ok);
  assert.equal(fs.readFileSync(file,'utf8'), raw.replace(',b\n',',c\n'));
  fs.writeFileSync(file,Buffer.from([0xd6,0xd0,0xce,0xc4]));
  await assert.rejects(readTableFile(file),/UTF-8/);
  await assert.rejects(readTableMatrices(file),/UTF-8/);
});
test('不支持的列宽和样式修改不可显示保存成功', async () => {
  const file = await createFile('format', [header,...items]);
  const base = await readTableFile(file);
  const doc = structuredClone(base.workbookData);
  doc.sheets[doc.sheetOrder[0]].columnData[1] = {w:320};
  doc.sheets[doc.sheetOrder[0]].cellData[1][1].s = {bl:1};
  await assert.rejects(saveTableFile(file,doc,{
    baseWorkbookData:base.workbookData, expectedMtimeMs:base.mtimeMs,
    tablesCacheDir:cache, backupsDir:join(cache,'backups'),
  }), /样式|格式|列宽/);
});
test('临时文件校验期间被外部保存，不得再覆盖', async t => {
  const file = await createFile('race', [header,...items]);
  const external = await createFile('race-disk', [header,[1001,88]]);
  const base = await readTableFile(file);
  const doc = structuredClone(base.workbookData);
  doc.sheets[doc.sheetOrder[0]].cellData[1][1].v = 32;
  const prototype = Object.getPrototypeOf(new ExcelJS.Workbook().xlsx);
  const original = prototype.readFile;
  t.mock.method(prototype,'readFile',async function (target,...args) {
    const result = await original.call(this,target,...args);
    if (target.includes('.xiahua-save-')) fs.copyFileSync(external,file);
    return result;
  });
  await assert.rejects(saveTableFile(file, doc, {
    baseWorkbookData:base.workbookData,expectedMtimeMs:base.mtimeMs,
    tablesCacheDir:cache, backupsDir:join(cache,'backups'),
  }),/变化|更新|冲突/);
  assert.equal((await readSheet(file)).getCell('B2').value,88);
});

test('知识库草稿绑定分支和实际读取版本，保存后继续编辑仍可用', () => {
  const profile = id => ({id,knowledgeFolder:folder('kb-save-' + id)});
  let current = profile('a');
  const store = new XiaHuaKnowledgeStore({getActiveProfile:()=>current});
  const a = join(current.knowledgeFolder,'Same.md');
  fs.writeFileSync(a,'first');
  store.setProjectReadonly(false);
  const draft = store.readDocumentForUi('project/Same.md');
  current = profile('b');
  const b = join(current.knowledgeFolder,'Same.md');
  fs.writeFileSync(b,'first');
  store.setProjectReadonly(false);
  assert.throws(()=>store.saveDocument(draft.vpath,'stale',draft.revision), /变化|分支/);
  assert.equal(fs.readFileSync(b,'utf8'),'first');
  current = profile('a');
  const saved = store.saveDocument(draft.vpath,'second',draft.revision);
  assert.equal(fs.readFileSync(a,'utf8'),'second');
  fs.writeFileSync(a,'external');
  assert.throws(()=>store.saveDocument(saved.vpath,'third',saved.revision),/变化/);
  assert.equal(fs.readFileSync(a,'utf8'),'external');
});
test('普通同名知识文档导入跳过并保留原文', () => {
  const store = new XiaHuaKnowledgeStore({getActiveProfile:()=>null});
  const file=join(data,'knowledge','Game.md');
  fs.writeFileSync(file,'old');
  const res=store.importUploadedFiles('personal',[{relPath:'Game.md',content:'new'}]);
  assert.equal(fs.readFileSync(file,'utf8'),'old');
  assert.equal(res.skipped.length,1);
});

test('冲突确认只对看到的磁盘版本有效，即使文件时间戳相同', async () => {
  const file = await createFile('confirm', [header,...items]);
  setTime(file, sameTime);
  const base = await readTableFile(file);
  const doc = structuredClone(base.workbookData);
  doc.sheets[doc.sheetOrder[0]].cellData[1][1].v = 32;
  const save = confirmedRevision => saveTableFile(file,doc,{
    baseWorkbookData:base.workbookData, expectedMtimeMs:base.mtimeMs, expectedRevision:base.revision,
    confirmedRevision, forceMode:confirmedRevision ? 'overwrite-conflicts' : '',
    tablesCacheDir:cache, backupsDir:join(cache,'backups'),
  });
  const ws = await readSheet(file);
  async function externalSave(n) {
    ws.getCell('B2').value = n;
    await ws.workbook.xlsx.writeFile(file);
    setTime(file, sameTime);
  }
  await externalSave(55);
  const first = await save();
  assert.equal(first.conflict, 'CELL_CONFLICT');
  await externalSave(88);
  const again = await save(first.diskRevision);
  assert.equal(again.conflict, 'CELL_CONFLICT');
  assert.equal((await readSheet(file)).getCell('B2').value,88);
  assert.equal((await save(again.diskRevision)).ok,true);
  assert.equal((await readSheet(file)).getCell('B2').value,32);
});

test('共享样式编号相同但字体发生变化时禁止无效保存', async () => {
  const file = await createFile('shared-style', [header,...items]);
  const base = await readTableFile(file);
  const original = base.workbookData;
  original.sheets[original.sheetOrder[0]].cellData[1][1].s = 'shared';
  original.styles.shared = {bl:0};
  const doc = structuredClone(original);
  doc.styles.shared.bl = 1;
  await assert.rejects(saveTableFile(file,doc,{
    baseWorkbookData:original, expectedRevision:base.revision, tablesCacheDir:cache,
    backupsDir:join(cache,'backups'),
  }), /样式/);
});

test('只含可见文档的文件夹仍能删除，切换挂载目录后回到只读状态', () => {
  const current = {id:'docs',knowledgeFolder:folder('visible')};
  const store = new XiaHuaKnowledgeStore({getActiveProfile:()=>current});
  store.setProjectReadonly(false);
  const mount = store.getSnapshot().activeProfile.mountId;
  store.createDocument('project/Rules','demo.md','sample');
  assert.equal(store.deleteEntry('project/Rules').deleted, 'project/Rules');
  assert.equal(fs.existsSync(join(current.knowledgeFolder,'Rules')),false);
  current.knowledgeFolder = folder('other-mount');
  assert.throws(()=>store.assertMount(mount),/变化/);
  assert.equal(store.getSnapshot().activeProfile.projectReadonly, true);
});
