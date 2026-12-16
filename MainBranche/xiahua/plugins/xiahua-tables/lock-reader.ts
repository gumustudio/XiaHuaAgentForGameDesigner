/**
 * 虾滑 V2 表格防冲突锁检测（Univer 编辑器脏状态协同锁 + 外部 Excel/WPS 占用检测）。
 */
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

const LOCK_FILENAME = 'xiahua-open-tables-lock.json'
const HEARTBEAT_STALE_MS = 25_000

export interface OpenEditorLockEntry {
  readonly filePath: string
  readonly fileName: string
  readonly isDirty: boolean
  /** 策划当前是否正处于单元格编辑输入框激活态（尚未按回车提交） */
  readonly isEditing?: boolean
  readonly editingCellRef?: string
  readonly openedAt: number
  readonly updatedAt: number
  readonly lastLoadedMtimeMs: number
}

interface LockFilePayload {
  readonly version?: number
  readonly pid?: number
  readonly heartbeatAt?: number
  readonly tables?: Record<string, OpenEditorLockEntry>
}

function normalizePathKey(p: string): string {
  const r = resolve(String(p || '').trim())
  return process.platform === 'win32' ? r.toLowerCase() : r
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err: any) {
    // EPERM 说明进程存在但无权发信号；ESRCH 说明进程已退出
    return err?.code === 'EPERM'
  }
}

/**
 * 读取 Univer 编辑器对指定表格的实时锁状态（带心跳超时 + PID 存活双重防死锁校验）。
 */
export function checkEditorTableLock(dshHome: string, targetFilePath: string): OpenEditorLockEntry | null {
  const lockPath = join(dshHome, LOCK_FILENAME)
  if (!existsSync(lockPath)) return null

  let payload: LockFilePayload
  try {
    payload = JSON.parse(readFileSync(lockPath, 'utf8')) as LockFilePayload
  } catch {
    return null
  }

  if (!payload || typeof payload.tables !== 'object' || payload.tables === null) return null

  // 心跳防死锁：若超过 25s 无心跳且对应桌面进程已退出，则判定为异常崩溃残留锁并自动放行
  const heartbeatAt = Number(payload.heartbeatAt || 0)
  const pid = Number(payload.pid || 0)
  if (heartbeatAt > 0 && Date.now() - heartbeatAt > HEARTBEAT_STALE_MS) {
    if (!pid || !isProcessAlive(pid)) {
      return null
    }
  }

  const key = normalizePathKey(targetFilePath)
  const entry = payload.tables[key]
  if (entry) return entry

  for (const item of Object.values(payload.tables)) {
    if (item && item.filePath && normalizePathKey(item.filePath) === key) {
      return item
    }
  }
  return null
}

export interface ExternalLockCheckResult {
  readonly locked: boolean
  readonly reason?: string
  readonly lockFile?: string
}

/**
 * 检测外部 Excel / WPS 进程是否正在打开并占用目标表格：
 * 1. 检查同目录是否存在 Office/WPS 临时锁文件 `~$<filename>`；
 * 2. 在 Windows 上执行非破坏性读写句柄探测（`r+`），若文件被外部独占锁定会抛出 EBUSY / EACCES / EPERM。
 */
export function checkExternalFileLock(targetFilePath: string): ExternalLockCheckResult {
  const resolved = resolve(targetFilePath)
  const dir = dirname(resolved)
  const name = basename(resolved)

  // 1. Office / WPS 临时锁文件检测
  const lockCandidates = [
    join(dir, `~$${name}`),
    // 长文件名时 Excel 可能截断前两个字符
    ...(name.length > 2 ? [join(dir, `~$${name.slice(2)}`)] : []),
  ]
  for (const candidate of lockCandidates) {
    if (existsSync(candidate)) {
      return {
        locked: true,
        lockFile: candidate,
        reason: `检测到同目录存在外部表格临时锁文件（${basename(candidate)}），疑似 Excel 或 WPS 正在打开该表。请先关闭外部表格软件后再试。`,
      }
    }
  }

  // 2. 写句柄占用探测（不写入任何字节）
  if (existsSync(resolved)) {
    let fd: number | null = null
    try {
      fd = openSync(resolved, 'r+')
    } catch (err: any) {
      const code = String(err?.code || '')
      if (code === 'EBUSY' || code === 'EACCES' || code === 'EPERM' || code === 'ETXTBSY') {
        return {
          locked: true,
          reason: `目标表格文件当前正被外部进程占用（${code}），疑似被 Excel / WPS 或其他程序锁定。请先关闭占用程序后再执行写入。`,
        }
      }
    } finally {
      if (fd !== null) {
        try {
          closeSync(fd)
        } catch {
          // ignore
        }
      }
    }
  }

  return { locked: false }
}
