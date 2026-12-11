/**
 * 虾滑 V2 原生长期记忆与每日自动做梦整理（AutoDream）— 宿主服务与出厂定时任务种子。
 *
 * 职责：
 * 1. 初始化并暴露 `ctx.xiahuaMemory` 服务，读写 `$DSH_HOME/xiahua-memory/` 分层 Markdown 记忆；
 * 2. 提供宿主侧增量会话采集能力（`collectDreamDigests` / `commitDreamCursor`）；
 * 3. 在 `schedule` 与 `sessionController` 就绪后，检查 `dream-state.json` 的 `seededScheduleId`：
 *    - 仅在首次未初始化时调用 `ctx.schedule.create` 预置一条默认开启态的 `每日记忆整理（AutoDream）` 定时任务；
 *    - 若用户后续在「自动化任务」页暂停、改时间、编辑提示词、删除或点击“立即执行”，严格尊重用户修改，绝不重置。
 */
import { collectDreamDigests, type DreamCollectOptions } from './dream-collector.ts'
import { XiaHuaMemoryStore } from './memory-store.ts'

export const name = 'xiahua-memory'

export const AUTODREAM_TITLE = '每日记忆整理（AutoDream）'

export const AUTODREAM_PROMPT = [
  '【AutoDream 每日记忆整理任务】',
  '请严格按以下 4 步完成本次增量长期记忆整理，全过程保持客观精炼、杜绝空话与臆造：',
  '',
  '第 1 步（采集增量）：',
  '- 调用 `xiahua_dream_collect`（`action: "collect"`）获取自上次做梦以来的有效工作对话摘要。',
  '- 如果返回的 `includedCount === 0`（无新的有效工作对话），立即调用 `xiahua_dream_collect`（`action: "commit"`，传入本次 `collectedUntil` 与 `summary: "今日无新工作记忆需整理"`），然后仅简短回复「今日无新工作记忆需整理」并直接结束，不要改写任何记忆文件。',
  '',
  '第 2 步（四类提炼）：',
  '- 从采集到的有效工作对话中，仅提炼具体、可复用、可操作的经验，严禁写入寒暄、客套话或无信息量的复述：',
  '  1. `project.md`：项目配表规范、表头结构、ID 段规则、数值公式与业务术语；',
  '  2. `lessons.md`：被策划纠正过的踩坑教训，每条必须明确写成「错误做法 -> 下次遇到怎么做」；',
  '  3. `preferences.md`：策划个人工作习惯、工具使用偏好与回复格式偏好；',
  '  4. `recent.md`：带日期（`YYYY-MM-DD`）的近期推进事项与阶段结论。',
  '',
  '第 3 步（去重合并与纠偏覆盖）：',
  '- 先用 `xiahua_memory_read` 读取当前记忆文件（可传 `file: "all"` 先看总览，再读需更新的文件）。',
  '- 将新经验与旧记录去重合并；若较新的对话修正或推翻了旧结论，直接原地更新替换旧条目，严禁留下互相矛盾的记忆。',
  '- 使用 `xiahua_memory_write` 写回更新后的分类文件（无新增/变化的分类无需重写）。',
  '',
  '第 4 步（冷归档、重建索引与推进游标）：',
  '- 检查 `recent.md` 中超过 14 天未再触及的临时记录：先用 `xiahua_memory_write(file: "archive.md", mode: "append")` 移入 `archive.md`（只归档不硬删），再从 `recent.md` 中清理已归档条目。',
  '- 用 `xiahua_memory_write(file: "MEMORY.md", mode: "replace")` 重新生成精炼核心索引，**严格控制在 150 行且 4KB 以内**（仅保留高频核心规范、关键教训、偏好与近期重点，并注明详细内容所在分类文件）。',
  '- 调用 `xiahua_dream_collect`（`action: "commit"`，传入本次 `collectedUntil` 与简要 `summary`）推进游标。',
  '- 最后在当前梦境会话输出一份简短清晰的整理报告：本次扫描/入选会话数、各分类新增与合并修正条数、冷归档条数，以及 `MEMORY.md` 当前行数与字节数。',
].join('\n')

function extractReservedSessionId(entry: any): string | null {
  const sid = entry?.target?.sessionId
  return typeof sid === 'string' && sid.trim() ? sid.trim() : null
}

export function apply(ctx: any): void {
  const store = new XiaHuaMemoryStore()
  let seedingInFlight: Promise<void> | null = null

  const service = {
    store,
    memoryDir: store.memoryDir,
    listFiles: () => store.listFiles(),
    readFile: (target: unknown) => store.readFile(target),
    writeFile: (target: unknown, content: unknown, mode?: unknown) => store.writeFile(target, content, mode),
    getPromptIndex: () => store.getPromptIndex(),
    readDreamState: () => store.readDreamState(),
    collectDreamDigests: (options?: DreamCollectOptions) => collectDreamDigests(ctx, store, options),
    commitDreamCursor: (until?: string, summary?: string) => {
      const nowIso = new Date().toISOString()
      const validUntil = typeof until === 'string' && Number.isFinite(Date.parse(until))
        ? new Date(Date.parse(until)).toISOString()
        : nowIso
      const prev = store.readDreamState()
      const next = store.updateDreamState({
        lastDreamAt: validUntil,
        lastRunAt: nowIso,
        lastSummary: typeof summary === 'string' && summary.trim() ? summary.trim().slice(0, 500) : prev.lastSummary,
        runsCount: prev.runsCount + 1,
      })
      return {
        ok: true,
        dreamState: next,
      }
    },
  }

  ctx.provide('xiahuaMemory', service)

  // 注入 DSH 原生 schedule 与 sessionController：确保首次启动幂等预置「每日记忆整理（AutoDream）」
  ctx.inject(['schedule', 'sessionController'], (schedCtx: any) => {
    const ensureAutoDreamSeeded = async () => {
      const state = store.readDreamState()
      if (state.seededScheduleId) {
        // 已完成过一次出厂初始化：严格尊重用户后续暂停、改时间、编辑或删除，绝不强行重置
        return
      }

      // 容错检查：若任务库中已存在同名任务（例如用户清过 dream-state.json），直接回填 ID 不重复创建
      try {
        const existingList = typeof schedCtx.schedule.catalog === 'function'
          ? await schedCtx.schedule.catalog()
          : (await schedCtx.schedule.list({ limit: 200 }))?.items || []
        const existing = Array.isArray(existingList)
          ? existingList.find((item: any) => item?.title === AUTODREAM_TITLE)
          : undefined
        if (existing && typeof existing.id === 'string') {
          store.updateDreamState({
            seededScheduleId: existing.id,
            dreamSessionId: extractReservedSessionId(existing),
          })
          return
        }
      } catch (err) {
        schedCtx.logger?.warn?.(`[xiahua-memory] 查询已有自动化任务失败，将继续尝试初始化 AutoDream: ${String(err)}`)
      }

      try {
        const created = await schedCtx.schedule.create({
          title: AUTODREAM_TITLE,
          prompt: AUTODREAM_PROMPT,
          timing: {
            kind: 'daily',
            daily: {
              time: '03:00:00',
              time_zone: 'Asia/Shanghai',
            },
          },
          target: {
            kind: 'new_once',
            create: {
              agentPreset: 'xiahua-designer',
            },
          },
        })
        store.updateDreamState({
          seededScheduleId: String(created.id),
          dreamSessionId: extractReservedSessionId(created),
        })
        schedCtx.logger?.info?.(`[xiahua-memory] 已出厂预置自动化任务「${AUTODREAM_TITLE}」(${String(created.id)})`)
      } catch (err) {
        schedCtx.logger?.warn?.(`[xiahua-memory] 预置 AutoDream 自动化任务失败（不影响主流程）: ${String(err)}`)
      }
    }

    schedCtx.effect(() => {
      if (!seedingInFlight) {
        seedingInFlight = ensureAutoDreamSeeded().finally(() => {
          seedingInFlight = null
        })
      }
      return undefined
    }, 'xiahua-memory: seed autodream schedule')
  })
}
