'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { join } = path;
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const { desktop, plugins, data, folder } = require('./test-env.cjs');

// 仅替换 Electron 窗口对象。加载实际 IPC 处理器，不打开任何图形界面。
function desktopModule(name) {
  const file = join(desktop,name);
  const localRequire = createRequire(file);
  const stub = {exports:{}};
  const load = Function('module','require','__dirname',fs.readFileSync(file,'utf8'));
  load(stub, key => key === 'electron' ? {} : localRequire(key), path.dirname(file));
  return stub.exports;
}

function flowFixture(t) {
  const {registerFlowchartIpc} = desktopModule('flowchart-backend/ipc-register.js');
  const handlers = new Map();
  const ipcMain = {handle: (name,handler) => handlers.set(name, handler)};
  const service = registerFlowchartIpc({ipcMain,dataDir:data,getMainWindow:()=>null});
  t.after(()=>service.dispose());
  return (name,payload) => handlers.get('xiahua:flowchart:'+name)(null,payload);
}

test('流程图保存绑定实际工作区和原始版本，不能跨目录或覆盖后续修改', t=>{
  const call = flowFixture(t);
  const cwd = folder('flow-A'), other = folder('flow-B');
  const {file} = call('create',{cwd,name:'Graph'});
  call('create',{cwd:other,name:'Graph'});
  const base = call('read',{cwd,file});
  const payload = {cwd,file,doc:{...base.doc,title:'edit'},expectedRevision:base.revision};
  assert.equal(call('save',{...payload,cwd:other}).ok,false);
  assert.equal(call('save',{...payload,cwd:join(cwd,'missing')}).ok,false);
  assert.equal(call('save',payload).ok,true);
  assert.equal(call('save',payload).ok,false);
  assert.equal(call('read',{cwd:other,file}).doc.title,'Graph');
});

test('人工接管后拒绝新的浏览器指令，用户恢复后才重新允许', async t=>{
  const {createBrowserCdpController} = desktopModule('browser-backend/cdp-controller.js');
  const app = new EventEmitter(), ipcMain = new EventEmitter();
  const sent=[];
  const win = {isDestroyed:()=>false,webContents:{isDestroyed:()=>false,send:(ch,cmd)=>{
    if (ch !== 'xiahua:browser:command') return;
    sent.push(cmd.method);
    queueMicrotask(()=>ipcMain.emit('xiahua:browser:command-reply',{}, {requestId:cmd.requestId,ok:true,result:{}}));
  }}};
  const browser = createBrowserCdpController({app,ipcMain,getMainWindow:()=>win});
  t.after(()=>browser.dispose());
  const running=browser.handleNavigate({action:'tabs'});
  ipcMain.emit('xiahua:browser:human-takeover',{});
  await assert.rejects(running,/接管/);
  await assert.rejects(browser.handleNavigate({action:'new_tab'}),/接管/);
  assert.deepEqual(sent,['listTabs']);
  ipcMain.emit('xiahua:browser:resume-ai',{});
  assert.ok((await browser.handleNavigate({action:'new_tab'})).ok);
});

test('更新包字节数和摘要必须匹配，断流或错误文件不能进入已下载状态', async t=>{
  const {createHash}=require('node:crypto');
  const {XiaHuaUpdaterService}=require(join(plugins,'xiahua-about/updater.ts'));
  const root=folder('offline-update');
  const digest=createHash('sha256').update('good').digest('hex');
  const asset={name:'review.zip',size:4,digest:'sha256:'+digest,downloadUrl:'https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/download/v1.2.5/review.zip'};
  const latestRelease={version:'1.2.5',tagName:'v1.2.5',assets:[asset],recommendedAsset:asset};
  fs.writeFileSync(join(root,'xiahua-update-state.json'),JSON.stringify({latestRelease}));
  const updater=new XiaHuaUpdaterService(root);
  // 完全离线，所有响应都是内存样本，禁止调用真实安装器。
  let contents;
  t.mock.method(globalThis,'fetch',async()=>new Response(contents));
  for (contents of ['g','oops','good']) {
    if (contents !== 'good') {
      await assert.rejects(updater.downloadLatestInstaller(),/不完整|校验失败/);
      assert.equal(updater.getSnapshot().isDownloadedForLatest,false);
    } else {
      assert.equal((await updater.downloadLatestInstaller()).isDownloadedForLatest,true);
    }
  }
  fs.writeFileSync(updater.getSnapshot().state.downloadedFile.filePath,'oops');
  t.mock.method(require('node:child_process'), 'spawn', () => { throw new Error('测试禁止启动外部进程'); });
  assert.throws(()=>updater.launchDownloadedInstaller(),/校验|变化|完整/);
});

test('退出保护在保存期间或默认取消时不退出，仅在明确放弃后退出', async ()=>{
  const {canQuit} = require(join(desktop,'quit-guard.js'));
  let answer=0;
  const prompt=async options=>{
    assert.equal(options.cancelId,0);
    return {response:answer};
  };
  assert.equal(await canQuit(async()=>({pending:[]}),prompt),true);
  assert.equal(await canQuit(async()=>({pending:['表格']}),prompt),false);
  answer=1;
  assert.equal(await canQuit(async()=>({pending:['流程图']}),prompt),true);
  assert.equal(await canQuit(async()=>({saving:true}),prompt),false);
});
test('冷启动使用 Node 启动 npm CLI，跳过 Windows 的 .cmd 直调限制', async ()=>{
  const {resolveNpmCli}=await import(require('node:url').pathToFileURL(join(desktop,'scripts/npm-cli.mjs')));
  const version=require('node:child_process').execFileSync(process.execPath,[resolveNpmCli(),'--version'],{windowsHide:true, encoding:'utf8'});
  assert.match(version.trim(),/^\d+\.\d+\.\d+$/);
});
test('安装清单只清理未修改的程序文件，保留用户添加和改过的文件', ()=>{
  const {createManifest,cleanInstalledFiles}=require(join(desktop,'scripts/installed-files.cjs'));
  const root=folder('installed');
  fs.mkdirSync(join(root,'resources'));
  for (const f of ['XiaHua.exe','resources/app.asar','resources/guide.md']) fs.writeFileSync(join(root,f),'owned');
  const manifest=createManifest(root);
  fs.writeFileSync(join(root,'resources/guide.md'),'edited');
  fs.writeFileSync(join(root,'resources/user.xlsx'),'my table');
  cleanInstalledFiles(root,manifest);
  assert.equal(fs.existsSync(join(root,'XiaHua.exe')),false);
  assert.equal(fs.readFileSync(join(root,'resources/guide.md'),'utf8'),'edited');
  assert.equal(fs.readFileSync(join(root,'resources/user.xlsx'),'utf8'),'my table');
});
test('安装与卸载禁止按进程名强杀或递归删除用户安装根目录', ()=>{
  const source=['make-fast-installer.mjs','safe-install.nsh'].map(file=>fs.readFileSync(join(desktop,'scripts',file),'utf8')).join('\n');
  assert.equal(/taskkill|rmdir\s+\/[sr]\s+.*\$(INSTDIR|OldBackupDir)/i.test(source),false);
  assert.ok(source.includes('InstallLocation') && source.includes('CreateFileW'));
});

// 在无窗口环境执行入口的实际事件处理函数，只替换渲染、钩子和 IPC 边界。
function rendererSource(file) {
  const source = fs.readFileSync(join(desktop, file), 'utf8');
  return (start, end) => {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    assert.ok(from >= 0 && to > from, '找不到界面处理函数 ' + start);
    return source.slice(from, to);
  };
}

test('保存等待期间的新输入仍需保存且保留脏锁，第二次保存才清锁', async () => {
  const block = rendererSource('tables-editor/src/index.js');
  const snapshots = [], locks = [];
  const gate = Promise.withResolvers();
  const ui = {
    activeKey: 'edit', renderTabs() {}, renderToolbarAndBanners() {}, notify() {},
    tablesApi: {
      async save({workbookData}) {
        snapshots.push(workbookData);
        await gate.promise;
        return {ok: true, revision: String(snapshots.length)};
      },
      async syncLock(state) { locks.push(state.isDirty); },
    },
  };
  const saveTab = Function(...Object.keys(ui), [
    block('function cloneWorkbookBaseline(', 'function escapeHtml('),
    block('function syncTabLockState(', 'async function mountOrReloadTab('),
    block('async function saveTab(', 'function closeTab('),
    'return saveTab',
  ].join('\n'))(...Object.values(ui));
  const sheet = {B3: 20};
  const tab = {key:'edit', filePath:'edit.xlsx', dirty:true, editEpoch:1, host:{getSnapshot:()=>sheet}};
  const saving = saveTab(tab);
  assert.ok(tab.saving);
  sheet.B3 = 99;
  tab.editEpoch++;
  gate.resolve();
  assert.equal((await saving).pendingEdits, true);
  assert.equal(tab.dirty, true);
  assert.equal(tab.baseWorkbookData.B3, 20);
  assert.deepEqual(locks, [true]);
  assert.equal((await saveTab(tab)).ok, true);
  assert.deepEqual(snapshots.map(s => s.B3), [20,99]);
  assert.deepEqual(locks, [true,false]);
});

test('工作区通知和其他分支同名图更新不能冲掉草稿或改变保存目标', async t => {
  const call = flowFixture(t);
  const cwd = folder('ui-A'), other = folder('ui-B');
  const {file} = call('create', {cwd, name:'Skill'});
  call('create', {cwd:other, name:'Skill'});
  let onWorkspace;
  const api = {flowchart:{
    getWorkspace: async () => ({ok:true, cwd}),
    onWorkspaceUpdated: fn => { onWorkspace = fn; },
  }};
  for (const key of ['read','list','save']) api.flowchart[key] = async payload => call(key,payload);

  const block = rendererSource('flowchart-editor/src/index.jsx');
  const slots = [], refs = [], effects = [];
  let pos, refId;
  const hooks = {
    useState(initial) {
      const i = pos++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
    },
    useRef: value => refs[refId++] ??= {current:value},
    useCallback: fn => fn, useMemo: fn => fn(), useEffect: fn => effects.push(fn),
    localStorage: {getItem:()=>JSON.stringify([file]), setItem() {}},
    window: {addEventListener() {}}, MarkerType: {ArrowClosed:'arrow'}, setTimeout:()=>0,
  };
  const component = Function(...Object.keys(hooks), [
    block('const OPEN_TABS_STORAGE_PREFIX', 'function formatRelativeTime('),
    block('function docToRfNodes(', 'function FitViewTrigger('),
    block('function StandaloneFlowchartApp(', '// 仅关闭页签'),
    'return {workspace, activeFile, title, dirty, setTitle, markDirty, pendingWorkspace, handleExternalChange, handleSave} }',
    'return StandaloneFlowchartApp',
  ].join('\n'))(...Object.values(hooks));
  const render = () => {
    pos = refId = effects.length = 0;
    return component({api,controllerRef:{},isVisibleFn:()=>true});
  };
  render();
  for (const effect of [...effects]) effect();
  await new Promise(setImmediate);
  let ui = render();
  assert.equal(ui.activeFile, file);
  ui.setTitle('草稿 A');
  ui.markDirty();
  onWorkspace({cwd,profileName:'新显示名'});
  await new Promise(setImmediate);
  ui = render();
  assert.equal(ui.title,'草稿 A');
  await ui.handleExternalChange({type:'saved',source:'ai',cwd:other,file});
  onWorkspace({cwd:other});
  ui = render();
  assert.equal(ui.workspace.cwd,cwd);
  assert.equal(ui.pendingWorkspace.cwd,other);
  assert.equal(ui.dirty,true);
  await ui.handleSave();
  assert.equal(call('read',{cwd,file}).doc.title,'草稿 A');
  assert.equal(call('read',{cwd:other,file}).doc.title,'Skill');
});

test('旧发布接口缺摘要时需核对同名 .sha256 与文件名', async t => {
  const {XiaHuaUpdaterService} = require(join(plugins,'xiahua-about/updater.ts'));
  const root = folder('sidecar-update');
  const sha = require('node:crypto').createHash('sha256').update('test').digest('hex');
  const asset = {name:'demo.exe', size:4, downloadUrl:'https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/download/v1.2.5/demo.exe'};
  const sidecar = {name:asset.name+'.sha256', size:75, downloadUrl:asset.downloadUrl+'.sha256'};
  const latestRelease = {version:'1.2.5',tagName:'v1.2.5',assets:[asset,sidecar],recommendedAsset:asset};
  fs.writeFileSync(join(root,'xiahua-update-state.json'),JSON.stringify({latestRelease}));
  let name = 'other.exe';
  t.mock.method(globalThis,'fetch',async url => new Response(url === sidecar.downloadUrl ? sha+'  '+name+'\n' : 'test'));
  const updater = new XiaHuaUpdaterService(root);
  await assert.rejects(updater.downloadLatestInstaller(), /SHA-256/);
  name = asset.name;
  assert.equal((await updater.downloadLatestInstaller()).isDownloadedForLatest, true);
});

test('卸载清单被改动后中止清理，旧版本无清单时只移除匹配文件', () => {
  const helper = join(desktop,'scripts/installed-files.cjs');
  const {createManifest, MANIFEST, digest} = require(helper);
  const {spawnSync} = require('node:child_process');
  const root = folder('install-list');
  fs.mkdirSync(join(root,'resources'));
  fs.writeFileSync(join(root,'XiaHua.exe'),'new');
  fs.writeFileSync(join(root,'resources/app.asar'),'common');
  const bytes = JSON.stringify(createManifest(root));
  const hash = digest(bytes);
  const fallback = join(folder('fallback'),'reference.json');
  fs.writeFileSync(fallback,bytes);
  fs.writeFileSync(join(root,MANIFEST),bytes+' ');
  const run = old => spawnSync(process.execPath,[helper,root,old,fallback,hash],{windowsHide:true,encoding:'utf8'});
  const invalid = run(hash);
  assert.notEqual(invalid.status,0);
  assert.match(invalid.stderr,/清单不匹配/);
  assert.ok(fs.existsSync(join(root,'resources/app.asar')));
  fs.writeFileSync(join(root,'XiaHua.exe'),'old');
  fs.writeFileSync(join(root,'notes.md'),'mine');
  assert.equal(run('legacy').status,0);
  assert.equal(fs.existsSync(join(root,'resources/app.asar')),false);
  assert.equal(fs.readFileSync(join(root,'XiaHua.exe'),'utf8'),'old');
  assert.equal(fs.readFileSync(join(root,'notes.md'),'utf8'),'mine');
});

test('测试安装包必须在编译时设置独立目录，正式包拦截带引号的目录参数', () => {
  const script = fs.readFileSync(join(desktop,'scripts/make-fast-installer.mjs'),'utf8');
  const init = script.slice(script.indexOf('const onInitBlock'),script.indexOf('const nsiContent'));
  const demo = init.slice(0, init.indexOf('FunctionEnd'));
  assert.match(demo, /StrCpy \$INSTDIR .*testDir/);
  assert.match(demo, /SetSilent silent/);
  assert.doesNotMatch(demo, /ReadRegStr|LOCALAPPDATA/);
  assert.match(init, /\$CMDLINE .*"\/D=/);
  assert.match(init, /\$CMDLINE .*\/D="/);
});
