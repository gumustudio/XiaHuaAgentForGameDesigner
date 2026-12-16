/**
 * 虾滑 V2 策划表格 AI 专用工具集（挂载于 preset-xiahua-designer 预设作用域内）。
 *
 * 注册 3 个聚焦工具：
 * 1. `xiahua_table_investigate` : 毫秒级跨表 ID / 关键词秒查（含主键定义 + 跨表外键引用）
 * 2. `xiahua_table_query`       : 查看多行表头结构（schema）或按真实列名条件筛选数据行（query，错列名严报错+相似提示）
 * 3. `xiahua_table_edit`        : 三重防冲突安全改表（支持改单元格/新增行/复制模板行，写前拦截编辑器脏状态与过期基线，
 *                                 通过 output.presentationMeta 向对话流渲染字段级 Diff 卡片与一键撤回按钮）
 */

import { basename, extname, isAbsolute, resolve, sep } from 'node:path'

export const name = 'xiahua-tables-tools'
export const inject = ['tools']

const PROTECTED_TABLE_EXTS = new Set(['.xlsx', '.xlsm', '.xls', '.xlsb', '.csv', '.tsv'])
const DIRECT_FILE_MUTATION_TOOLS = new Set([
  'write',
  'edit',
  'str_replace_editor',
  'apply_patch',
  'create_document',
  'edit_document',
  'write_document',
  'document_write',
  'document_edit',
])
const SHELL_MUTATION_TOOLS = new Set(['pwsh', 'bash', 'sh', 'powershell', 'cmd'])
const SHELL_WRITE_HINT_RE = /\b(to_excel|to_csv|write_excel|writeFile|writeFileSync|copyFileSync|renameSync|Out-File|Set-Content|Add-Content|Export-Csv|Copy-Item|Move-Item|Remove-Item|shutil\.(?:copy|move)|\.save\s*\()/i

function getTablesHost(ctx: any): any {
  return typeof ctx.get === 'function' ? ctx.get('xiahuaTables') : ctx.xiahuaTables
}

function extractSessionId(exec: any): string {
  return String(exec?.agent?.id || '').trim()
}

function normPathForCompare(p: string): string {
  const resolved = resolve(p)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isInsideFolder(candidatePath: string, folderPath: string): boolean {
  const normCand = normPathForCompare(candidatePath)
  const normFolder = normPathForCompare(folderPath)
  const prefix = normFolder.endsWith(sep) ? normFolder : `${normFolder}${sep}`
  return normCand === normFolder || normCand.startsWith(prefix)
}

function collectCandidatePathsFromToolArgs(toolName: string, args: any): string[] {
  if (!args || typeof args !== 'object') return []
  const candidates: string[] = []
  for (const key of ['path', 'file_path', 'filePath', 'target', 'target_file', 'output', 'outputPath', 'destination', 'dest']) {
    if (typeof args[key] === 'string' && args[key].trim()) {
      candidates.push(args[key].trim())
    }
  }
  if (toolName === 'apply_patch' && typeof args.patch === 'string') {
    const patchLines = args.patch.split(/\r?\n/u)
    for (const line of patchLines) {
      const m = line.match(/^\*\*\*\s+(?:Update|Add|Delete|Move to)\s+File:\s+(.+)$/u)
      if (m?.[1]?.trim()) candidates.push(m[1].trim())
    }
  }
  return candidates
}

function buildDirectWriteDenialReason(fileName: string): string {
  return (
    `安全护栏已拦截：禁止使用通用文件写入或终端脚本直接修改项目策划表格「${fileName}」。` +
    '直接覆写会绕过 Univer 人机协同脏锁、丢失 VBA 宏/批注/条件格式并缺失可视化 Diff 与一键撤回。' +
    '请先调用 xiahua_table_query 读取表头与最新行数据，再使用专用安全工具 xiahua_table_edit 修改。'
  )
}

export function apply(ctx: any): void {
  // ── 1. 毫秒级跨表 ID / 关键词秒查 ─────────────────────────────────────────
  ctx.tools.register({
    name: 'xiahua_table_investigate',
    description:
      '在当前项目环境（excelFolder）的所有策划配置表中毫秒级检索指定主键 ID 或关键词：' +
      '一次返回主键定义位置、所有跨表/同表外键引用位置及关键词命中摘要（含表名、Sheet、行号、列字母与文件 mtimeMs）。',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '要检索的主键 ID（如 "900101" / "101001"）或关键词（支持空格分隔多关键词 AND 匹配）。',
        },
        maxHits: {
          type: 'number',
          description: '每类命中的最大返回条数（默认 15，最大 50）。',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: any, exec?: any) {
      const host = getTablesHost(ctx)
      if (!host) return JSON.stringify({ ok: false, error: 'xiahuaTables 宿主服务未挂载' })
      try {
        const res = await host.investigate(String(args?.query || ''), Number(args?.maxHits || 15), extractSessionId(exec))
        return JSON.stringify({ ok: true, ...res }, null, 2)
      } catch (err: any) {
        return JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    },
  })

  // ── 2. 表结构查看与严格列名条件筛选 ────────────────────────────────────────
  ctx.tools.register({
    name: 'xiahua_table_query',
    description:
      '读取指定策划表格的表头结构（action="schema"，兼容 1~5 行中英文多行表头）或按真实列名条件筛选数据行（action="query"）。' +
      '列名支持英文键名或中文表头名；若列名拼写错误会直接报错并给出最相近的真实列名，严禁靠猜测编造。返回的 fileMtimeMs 可用于后续 xiahua_table_edit 基线校验。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['schema', 'query'],
          description: '操作类型：schema 查看工作表与列结构；query 按列名条件查询行数据。',
        },
        table: {
          type: 'string',
          description: '表格文件名或相对路径（如 "SkillConfig.xlsx"）。',
        },
        sheet: {
          type: 'string',
          description: '目标 Sheet 名称（query 时省略则默认首个非忽略数据 Sheet）。',
        },
        filters: {
          type: 'array',
          description: 'query 筛选条件数组（全部 AND 满足）。',
          items: {
            type: 'object',
            properties: {
              column: { type: 'string', description: '真实列名（英文键名或中文列名，如 "Author" 或 "跟进策划"）。' },
              op: {
                type: 'string',
                enum: ['eq', 'neq', 'contains', 'gt', 'gte', 'lt', 'lte', 'in', 'empty', 'not_empty'],
                description: '比较操作符，默认 eq。',
              },
              value: { type: 'string', description: '目标比较值（empty/not_empty 可省略）。' },
            },
            required: ['column'],
          },
        },
        columns: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：仅返回指定的列名列表（推荐显式指定以保持输出精炼）。',
        },
        rowNumbers: {
          type: 'array',
          items: { type: 'number' },
          description: '可选：精确按 1-based Excel 行号列表读取行。',
        },
        limit: {
          type: 'number',
          description: '最多返回行数（默认 20，上限 50）。',
        },
        offset: {
          type: 'number',
          description: '分页偏移量（默认 0）。',
        },
      },
      required: ['action', 'table'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
      ],
    },
    async execute(args: any, exec?: any) {
      const host = getTablesHost(ctx)
      if (!host) return JSON.stringify({ ok: false, error: 'xiahuaTables 宿主服务未挂载' })
      try {
        const sessionId = extractSessionId(exec)
        const action = String(args?.action || 'query')
        if (action === 'schema') {
          const res = await host.inspectSchema(String(args?.table || ''), args?.sheet, sessionId)
          return JSON.stringify({ ok: true, ...res }, null, 2)
        }
        const res = await host.queryRows(String(args?.table || ''), {
          sheet: args?.sheet,
          filters: Array.isArray(args?.filters) ? args.filters : [],
          columns: Array.isArray(args?.columns) ? args.columns : undefined,
          rowNumbers: Array.isArray(args?.rowNumbers) ? args.rowNumbers : undefined,
          limit: args?.limit,
          offset: args?.offset,
          sessionId,
        })
        return JSON.stringify({ ok: true, ...res }, null, 2)
      } catch (err: any) {
        return JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    },
  })

  // ── 3. 三重防冲突安全改表工具（带字段级可视化 Diff 卡片元数据） ─────────────
  ctx.tools.register({
    name: 'xiahua_table_edit',
    description:
      '修改项目策划配置表的唯一专用安全工具（支持按行号/主键/列条件精确改单元格 updates、新增行 appendRows、复制模板行 cloneRows）。' +
      '内建三重防冲突保险：① 检测 Univer 表格编辑器未保存脏状态（若策划改了未保存则硬性拦截，必须先提醒/询问策划保存，绝不强行覆盖）；' +
      '② 乐观基线 mtimeMs 校验；③ 外部 Excel/WPS 占用检测 + 写前自动备份 + 原子落盘，并在对话流自动渲染字段级 Diff 对比卡片（含一键撤回）。',
    parameters: {
      type: 'object',
      properties: {
        table: {
          type: 'string',
          description: '目标表格文件名或相对路径（如 "SkillConfig.xlsx"）。',
        },
        sheet: {
          type: 'string',
          description: '目标 Sheet 名称（推荐显式传入，如 "角色技能"）。',
        },
        expectedMtimeMs: {
          type: 'number',
          description: '可选：此前查表返回的 fileMtimeMs，用于乐观并发基线校验（省略时自动使用本会话最近读表基线）。',
        },
        forceOverwriteEditorDirty: {
          type: 'boolean',
          description: '仅在策划明确确认“放弃编辑器内未保存修改并由 AI 覆盖”后才允许设为 true；默认必须为 false！',
        },
        reason: {
          type: 'string',
          description: '简短说明本次改表意图（如 "调整赤焰剑士普攻一段伤害参数"）。',
        },
        updates: {
          type: 'array',
          description: '精确修改已有行的单元格列表。',
          items: {
            type: 'object',
            properties: {
              row: { type: 'number', description: '1-based Excel 行号（与 primaryKey/match 任选其一）。' },
              primaryKey: { type: 'string', description: '主键 ID 值（如 "101001"）。' },
              match: {
                type: 'object',
                description: '按多列等值条件定位行（键为真实列名）。',
              },
              set: {
                type: 'object',
                description: '要写入的新值映射（键必须为真实列名，如 { "DescParams": "95%|0" }）。',
              },
            },
            required: ['set'],
          },
        },
        appendRows: {
          type: 'array',
          description: '在表尾追加新行（每项为 { 列名: 值 } 对象）。',
          items: { type: 'object' },
        },
        cloneRows: {
          type: 'array',
          description: '基于已有模板行复制并覆写指定字段（保留样式与未改列默认值）。',
          items: {
            type: 'object',
            properties: {
              templateRow: { type: 'number', description: '模板行的 1-based Excel 行号。' },
              templatePrimaryKey: { type: 'string', description: '模板行的主键 ID（如 "101001"）。' },
              overrides: {
                type: 'object',
                description: '在新行中覆写的字段映射（至少覆写新主键 ID 等差异列）。',
              },
            },
            required: ['overrides'],
          },
        },
      },
      required: ['table'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args: unknown, value: any) => {
        if (!value || typeof value !== 'object') {
          return [{ type: 'text', text: String(value ?? '') }]
        }
        if (value.ok === false) {
          const lines = [
            `[改表已拦截 · ${value.conflict || 'ERROR'}] ${value.message || value.error || '未知错误'}`,
          ]
          if (value.hint) lines.push(`建议操作：${value.hint}`)
          return [{ type: 'text', text: lines.join('\n') }]
        }
        const diffLines = (value.changes || []).slice(0, 20).map(
          (c: any) => `- ${value.fileName} → ${value.sheet} R${c.row}(${c.primaryKey}) ${c.colLetter}(${c.colKey}): "${c.oldValue}" → "${c.newValue}"`,
        )
        const header = `已安全更新 ${value.fileName} → ${value.sheet}（影响 ${value.affectedRowCount} 行，共 ${value.totalCellChanges} 处字段变更；editId=${value.editId}，已自动备份并支持在 Diff 卡片一键撤回）：`
        return [{ type: 'text', text: [header, ...diffLines].join('\n') }]
      },
      presentationMeta: (_args: unknown, value: any) => {
        if (!value || typeof value !== 'object') return undefined
        if (value.ok === false && value.conflict) {
          return {
            kind: 'xiahua-table-conflict',
            conflict: value.conflict,
            message: value.message || '',
            hint: value.hint || '',
            filePath: value.filePath || '',
            fileName: value.fileName || '',
            relPath: value.relPath || '',
            sheet: value.sheet || '',
          }
        }
        if (value.ok === true) {
          return {
            kind: 'xiahua-table-diff',
            editId: value.editId,
            filePath: value.filePath,
            fileName: value.fileName,
            relPath: value.relPath,
            sheet: value.sheet,
            affectedRowCount: value.affectedRowCount,
            totalCellChanges: value.totalCellChanges,
            truncatedChanges: Boolean(value.truncatedChanges),
            changes: Array.isArray(value.changes) ? value.changes : [],
          }
        }
        return undefined
      },
    },
    async execute(args: any, exec?: any) {
      const host = getTablesHost(ctx)
      if (!host) return { ok: false, error: 'xiahuaTables 宿主服务未挂载' }
      try {
        return await host.applyEdit({
          table: String(args?.table || ''),
          sheet: typeof args?.sheet === 'string' ? args.sheet : undefined,
          sessionId: extractSessionId(exec),
          expectedMtimeMs: typeof args?.expectedMtimeMs === 'number' ? args.expectedMtimeMs : undefined,
          forceOverwriteEditorDirty: Boolean(args?.forceOverwriteEditorDirty),
          reason: typeof args?.reason === 'string' ? args.reason : undefined,
          updates: Array.isArray(args?.updates) ? args.updates : undefined,
          appendRows: Array.isArray(args?.appendRows) ? args.appendRows : undefined,
          cloneRows: Array.isArray(args?.cloneRows) ? args.cloneRows : undefined,
        })
      } catch (err: any) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  })

  // ── 4. 代码级单调执行护栏（防止通用 write/edit/document/pwsh 工具绕过防冲突闸门直接覆写策划表） ──
  if (typeof ctx.tools?.guard === 'function') {
    ctx.tools.guard((exec: any) => {
      const toolName = String(exec?.name || '').trim()
      if (!toolName || toolName.startsWith('xiahua_table_')) return undefined

      const host = getTablesHost(ctx)
      const excelCtx = host?.getExcelContext?.()
      const excelFolder = typeof excelCtx?.excelFolder === 'string' ? excelCtx.excelFolder.trim() : ''
      if (!excelFolder) return undefined

      const projectFolder = typeof excelCtx?.profile?.projectFolder === 'string'
        ? excelCtx.profile.projectFolder.trim()
        : ''
      const baseDirs = [
        exec?.environment?.cwd,
        projectFolder,
        excelFolder,
      ].filter((d): d is string => typeof d === 'string' && d.trim().length > 0)

      // 4A. 直接文件修改类工具路径检查
      if (DIRECT_FILE_MUTATION_TOOLS.has(toolName)) {
        const rawPaths = collectCandidatePathsFromToolArgs(toolName, exec?.arguments)
        for (const rawP of rawPaths) {
          const ext = extname(rawP).toLowerCase()
          if (!PROTECTED_TABLE_EXTS.has(ext)) continue
          if (isAbsolute(rawP)) {
            if (isInsideFolder(rawP, excelFolder)) {
              return buildDirectWriteDenialReason(basename(rawP))
            }
          } else {
            for (const dir of baseDirs) {
              const resolvedCandidate = resolve(dir, rawP)
              if (isInsideFolder(resolvedCandidate, excelFolder)) {
                return buildDirectWriteDenialReason(basename(resolvedCandidate))
              }
            }
          }
        }
      }

      // 4B. Shell/脚本类工具写策划表拦截（放行只读脚本与输出到项目表格目录外的图表/临时文件）
      if (SHELL_MUTATION_TOOLS.has(toolName)) {
        const cmd = String(exec?.arguments?.command || '')
        if (cmd && /\.(xlsx|xlsm|xls|xlsb|csv|tsv)\b/i.test(cmd)) {
          const hasRedirectToTable = />+\s*["']?[^"'\r\n]*\.(xlsx|xlsm|csv|tsv)\b/i.test(cmd)
          if (SHELL_WRITE_HINT_RE.test(cmd) || hasRedirectToTable) {
            const normFolderFwd = excelFolder.replace(/\\/g, '/').toLowerCase()
            const normFolderBack = excelFolder.replace(/\//g, '\\').toLowerCase()
            const folderLeaf = basename(excelFolder).toLowerCase()
            const cmdLower = cmd.toLowerCase()
            const cwdInExcelFolder = typeof exec?.environment?.cwd === 'string'
              && exec.environment.cwd.trim().length > 0
              && isInsideFolder(exec.environment.cwd, excelFolder)
            if (
              cwdInExcelFolder
              || cmdLower.includes(normFolderFwd)
              || cmdLower.includes(normFolderBack)
              || (folderLeaf.length >= 3 && cmdLower.includes(folderLeaf))
            ) {
              return buildDirectWriteDenialReason('excelFolder 内的策划表格')
            }
          }
        }
      }

      return undefined
    })
  }
}
