/**
 * 虾滑 V2 零依赖安全 ZIP 解压器（基于 Node 内置 node:zlib，参考 V1 skills-importer.ts）。
 *
 * 安全防护：
 * 1. 防路径穿越：拒绝 `..`、绝对路径、盘符、NUL 字节，逐条校验落盘目标严格位于临时解压根目录内；
 * 2. 防 ZIP 炸弹：限制最大条目数（500）、总解压体积上限（80 MB）；
 * 3. 自动跳过 __MACOSX 元数据目录并兼容单层根目录嵌套与顶层直接放 SKILL.md 两种打包方式。
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_DIR_SIGNATURE = 0x02014b50
const LOCAL_HEADER_SIGNATURE = 0x04034b50

const MAX_ZIP_ENTRIES = 500
const MAX_TOTAL_UNCOMPRESSED_BYTES = 80 * 1024 * 1024
const MAX_SINGLE_ENTRY_BYTES = 50 * 1024 * 1024

interface CentralDirEntry {
  fileName: string
  compressionMethod: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
  generalPurposeBitFlag: number
}

function findEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      return i
    }
  }
  return -1
}

function decodeZipFileName(raw: Buffer, utf8Flag: boolean): string {
  if (utf8Flag) return raw.toString('utf8')
  const utf8Text = raw.toString('utf8')
  // 若非 UTF-8 标志且解码出现替换字符，尝试按 Windows 中文常见编码 gb18030 解码
  if (utf8Text.includes('\uFFFD')) {
    try {
      return new TextDecoder('gb18030').decode(raw)
    } catch {
      return utf8Text
    }
  }
  return utf8Text
}

function parseCentralDirectory(buf: Buffer): CentralDirEntry[] {
  if (buf.length < 22) {
    throw new Error('ZIP 文件过小或格式无效')
  }
  const eocdOffset = findEocdOffset(buf)
  if (eocdOffset < 0) {
    throw new Error('未找到 ZIP 目录结束标识（文件可能损坏或非标准 ZIP 格式）')
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const centralDirSize = buf.readUInt32LE(eocdOffset + 12)
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16)

  if (totalEntries === 0) {
    throw new Error('ZIP 压缩包为空')
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP 条目数过多（${totalEntries}，上限 ${MAX_ZIP_ENTRIES}）`)
  }
  if (centralDirOffset + centralDirSize > buf.length) {
    throw new Error('ZIP 中央目录越界，压缩包可能已损坏')
  }

  const entries: CentralDirEntry[] = []
  let cursor = centralDirOffset

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== CENTRAL_DIR_SIGNATURE) {
      throw new Error('ZIP 中央目录记录损坏')
    }
    const generalPurposeBitFlag = buf.readUInt16LE(cursor + 8)
    const compressionMethod = buf.readUInt16LE(cursor + 10)
    const compressedSize = buf.readUInt32LE(cursor + 20)
    const uncompressedSize = buf.readUInt32LE(cursor + 24)
    const fileNameLength = buf.readUInt16LE(cursor + 28)
    const extraLength = buf.readUInt16LE(cursor + 30)
    const commentLength = buf.readUInt16LE(cursor + 32)
    const localHeaderOffset = buf.readUInt32LE(cursor + 42)

    if ((generalPurposeBitFlag & 0x01) !== 0) {
      throw new Error('暂不支持导入加密的 ZIP 技能包，请先取消密码后重新打包')
    }

    const nameStart = cursor + 46
    const nameEnd = nameStart + fileNameLength
    if (nameEnd > buf.length) {
      throw new Error('ZIP 文件名字段越界')
    }
    const utf8Flag = (generalPurposeBitFlag & 0x0800) !== 0
    const fileName = decodeZipFileName(buf.subarray(nameStart, nameEnd), utf8Flag)

    entries.push({
      fileName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      generalPurposeBitFlag,
    })

    cursor = nameEnd + extraLength + commentLength
  }

  return entries
}

function sanitizeZipEntryPath(rawName: string): string | null {
  if (rawName.includes('\0')) {
    throw new Error(`拦截包含非法 NUL 字符的压缩包条目：${rawName}`)
  }
  const normalized = rawName.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!normalized) return null
  if (normalized.startsWith('__MACOSX/') || normalized === '__MACOSX') return null
  if (isAbsolute(rawName) || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`拦截非法绝对路径条目：${rawName}`)
  }
  const segments = normalized.split('/').filter(Boolean)
  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      throw new Error(`拦截路径穿越条目：${rawName}`)
    }
  }
  return normalized
}

/**
 * 将 ZIP Buffer 安全解压到 targetDir（要求 targetDir 已存在且为独立临时目录）。
 */
export function extractZipBufferSafely(zipBuffer: Buffer, targetDir: string): void {
  const resolvedRoot = resolve(targetDir)
  const rootPrefix = resolvedRoot.endsWith(sep) ? resolvedRoot : `${resolvedRoot}${sep}`
  const entries = parseCentralDirectory(zipBuffer)

  let totalBytes = 0

  for (const entry of entries) {
    const safeRel = sanitizeZipEntryPath(entry.fileName)
    if (!safeRel) continue

    const isDir = entry.fileName.endsWith('/') || entry.fileName.endsWith('\\')
    const outPath = resolve(resolvedRoot, safeRel)
    if (outPath !== resolvedRoot && !outPath.startsWith(rootPrefix)) {
      throw new Error(`拦截非法解压路径：${entry.fileName}`)
    }

    if (isDir) {
      mkdirSync(outPath, { recursive: true })
      continue
    }

    if (entry.uncompressedSize > MAX_SINGLE_ENTRY_BYTES) {
      throw new Error(`单个文件体积过大：${safeRel}`)
    }

    const lh = entry.localHeaderOffset
    if (lh + 30 > zipBuffer.length || zipBuffer.readUInt32LE(lh) !== LOCAL_HEADER_SIGNATURE) {
      throw new Error(`ZIP 条目 "${safeRel}" 本地文件头损坏`)
    }
    const lhNameLen = zipBuffer.readUInt16LE(lh + 26)
    const lhExtraLen = zipBuffer.readUInt16LE(lh + 28)
    const dataStart = lh + 30 + lhNameLen + lhExtraLen
    const dataEnd = dataStart + entry.compressedSize
    if (dataEnd > zipBuffer.length) {
      throw new Error(`ZIP 条目 "${safeRel}" 数据越界`)
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd)
    let fileContent: Buffer
    if (entry.compressionMethod === 0) {
      fileContent = compressedSlice
    } else if (entry.compressionMethod === 8) {
      try {
        fileContent = inflateRawSync(compressedSlice, { maxOutputLength: MAX_SINGLE_ENTRY_BYTES })
      } catch (err: any) {
        throw new Error(`解压条目 "${safeRel}" 失败：${err instanceof Error ? err.message : String(err)}`)
      }
    } else {
      throw new Error(`不支持的 ZIP 压缩算法 (${entry.compressionMethod})：${safeRel}`)
    }

    totalBytes += fileContent.length
    if (totalBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error(`ZIP 解压后总体积超过上限（${(MAX_TOTAL_UNCOMPRESSED_BYTES / 1024 / 1024).toFixed(0)} MB）`)
    }

    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, fileContent)
  }
}

/**
 * 定位解压后技能包根目录（兼容直接放 SKILL.md 或单层目录包裹 SKILL.md）。
 */
export function resolveExtractedSkillRoot(tempDir: string): string {
  if (existsSync(join(tempDir, 'SKILL.md'))) return tempDir
  const topDirs = readdirSync(tempDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== '__MACOSX')
  if (topDirs.length === 1) {
    const nested = join(tempDir, topDirs[0].name)
    if (existsSync(join(nested, 'SKILL.md'))) return nested
  }
  throw new Error('导入的 ZIP 包中未找到 SKILL.md（请确保 SKILL.md 位于压缩包根目录或唯一顶层文件夹内）')
}
