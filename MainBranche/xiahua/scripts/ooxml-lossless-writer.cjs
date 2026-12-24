/**
 * 虾滑 V2 无损 OOXML（.xlsx / .xlsm）局部保真回写引擎（纯 Node 内置模块实现，零外部依赖）。
 *
 * 设计目标与核心不变量：
 * 1. 原字节保留未触碰的 ZIP 部件：
 *    - `xl/vbaProject.bin`（VBA 宏）、`xl/styles.xml`、`xl/theme/*`、`xl/comments*.xml`、
 *      `xl/threadedComments/*`、`xl/drawings/*`、`xl/charts/*`、`xl/media/*`、`xl/tables/*`、
 *      `xl/pivotTables/*`、`customXml/*` 以及所有未修改的工作表，连重压缩都不做，100% 原始压缩字节直拷；
 * 2. 目标工作表仅对 `<sheetData>` 内真正发生变更的 `<row>` / `<c>` 做精确外科手术替换：
 *    - `<sheetPr>`（含 VBA 依赖的 `codeName`）、`<sheetViews>`（冻结窗格）、`<cols>`、`<mergeCells>`、
 *      `<conditionalFormatting>`、`<dataValidations>`、`<hyperlinks>`、`<drawing>`、`<legacyDrawing>`（批注锚点）、
 *      `<tableParts>`、`<extLst>`（Excel 365 扩展）100% 原文保留；
 *    - 修改单元格时默认继承原单元格 `s="..."` 样式索引（空白新格自动从同行模板或列样式继承边框/底色/字号/数字格式）；
 * 3. 字符串统一写入 `xl/sharedStrings.xml`（`t="s"`）：
 *    - 兼容各类游戏导表工具（Luban / Python xlrd / C# OpenXML 等不支持 `inlineStr` 的读取器）；
 *    - 原有富文本 `<si><r>...</r></si>` 与拼音 `<rPh>` 节点零破坏保留，已有纯文本自动复用索引；
 * 4. 公式与计算链安全：
 *    - 若覆盖了共享公式（Shared Formula `t="shared"`）的主单元格（Master），自动将从属单元格展开为平移后的独立公式，杜绝悬空 `si` 导致 Excel 报错修复；
 *    - 复制模板行（`cloneRows`）时自动按行偏移平移相对公式引用（如 R3 `=D3*E3` 复制到 R11 自动变为 `=D11*E11`，`$D$2` 保持绝对引用）；
 *    - 发生数值/公式变更时自动移除可选缓存 `xl/calcChain.xml`（同步清理 `.rels` 与 `[Content_Types].xml`）并标记 `fullCalcOnLoad="1"`，确保 Excel 打开零告警且自动重算依赖公式。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const MAX_EXCEL_ROW = 1048576;
const MAX_EXCEL_COL = 16384;

const SIG_LOCAL_FILE = 0x04034b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;

const SST_REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings';
const SST_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml';

// ─── 1. IEEE 802.3 CRC-32 表 ────────────────────────────────────────────────

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function nowDosDateTime() {
  const d = new Date();
  const dosTime = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { dosTime, dosDate };
}

// ─── 2. 无损 ZIP 读取与原字节写回器 ─────────────────────────────────────────

class LosslessZipArchive {
  /**
   * @param {Array<{
   *   name: string,
   *   versionMadeBy: number,
   *   versionNeeded: number,
   *   flags: number,
   *   method: number,
   *   dosTime: number,
   *   dosDate: number,
   *   crc: number,
   *   compressedData: Buffer,
   *   uncompressedSize: number,
   *   internalAttrs: number,
   *   externalAttrs: number,
   *   comment: Buffer,
   *   dirty: boolean
   * }>} entries
   * @param {Buffer} zipComment
   */
  constructor(entries, zipComment) {
    this.entries = entries;
    this.zipComment = zipComment || Buffer.alloc(0);
    this.byName = new Map();
    for (const e of entries) {
      this.byName.set(e.name, e);
    }
  }

  static fromBuffer(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 22) {
      throw new Error('无效的 XLSX/XLSM ZIP 文件（文件过小）');
    }

    // 从末尾逆向查找 EOCD 签名 0x06054b50（允许最多 65535 字节 ZIP 注释）
    const minEocdOffset = Math.max(0, buf.length - 22 - 65535);
    let eocdOffset = -1;
    for (let pos = buf.length - 22; pos >= minEocdOffset; pos--) {
      if (buf.readUInt32LE(pos) === SIG_EOCD) {
        const commentLen = buf.readUInt16LE(pos + 20);
        if (pos + 22 + commentLen <= buf.length) {
          eocdOffset = pos;
          break;
        }
      }
    }
    if (eocdOffset < 0) {
      throw new Error('无效的 XLSX/XLSM 文件：未找到 ZIP Central Directory 结尾记录');
    }

    if (eocdOffset >= 20 && buf.readUInt32LE(eocdOffset - 20) === SIG_ZIP64_LOCATOR) {
      const totalEntries16 = buf.readUInt16LE(eocdOffset + 10);
      const cdOffset32 = buf.readUInt32LE(eocdOffset + 16);
      if (totalEntries16 === 0xffff || cdOffset32 === 0xffffffff) {
        throw new Error('暂不支持超过 4GB / 65535 条目的超大 ZIP64 工作簿');
      }
    }

    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    const cdSize = buf.readUInt32LE(eocdOffset + 12);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);
    const zipCommentLen = buf.readUInt16LE(eocdOffset + 20);
    const zipComment = buf.subarray(eocdOffset + 22, eocdOffset + 22 + zipCommentLen);

    if (cdOffset + cdSize > eocdOffset) {
      throw new Error('损坏的 XLSX/XLSM ZIP 目录偏移');
    }

    const entries = [];
    let ptr = cdOffset;
    for (let i = 0; i < totalEntries; i++) {
      if (ptr + 46 > eocdOffset || buf.readUInt32LE(ptr) !== SIG_CENTRAL_DIR) {
        throw new Error(`损坏的 ZIP Central Directory 条目 (#${i})`);
      }
      const versionMadeBy = buf.readUInt16LE(ptr + 4);
      const versionNeeded = buf.readUInt16LE(ptr + 6);
      const flags = buf.readUInt16LE(ptr + 8);
      const method = buf.readUInt16LE(ptr + 10);
      const dosTime = buf.readUInt16LE(ptr + 12);
      const dosDate = buf.readUInt16LE(ptr + 14);
      const crc = buf.readUInt32LE(ptr + 16);
      const compressedSize = buf.readUInt32LE(ptr + 20);
      const uncompressedSize = buf.readUInt32LE(ptr + 24);
      const nameLen = buf.readUInt16LE(ptr + 28);
      const extraLen = buf.readUInt16LE(ptr + 30);
      const commentLen = buf.readUInt16LE(ptr + 32);
      const internalAttrs = buf.readUInt16LE(ptr + 36);
      const externalAttrs = buf.readUInt32LE(ptr + 38);
      const localHeaderOffset = buf.readUInt32LE(ptr + 42);

      const nameBuf = buf.subarray(ptr + 46, ptr + 46 + nameLen);
      const name = nameBuf.toString('utf8').replace(/\\/g, '/');
      if (name.includes('..')) {
        throw new Error(`拒绝包含路径穿越的非法 ZIP 条目: ${name}`);
      }
      const comment = Buffer.from(buf.subarray(ptr + 46 + nameLen + extraLen, ptr + 46 + nameLen + extraLen + commentLen));
      ptr += 46 + nameLen + extraLen + commentLen;

      if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== SIG_LOCAL_FILE) {
        throw new Error(`损坏的 ZIP Local File Header: ${name}`);
      }
      const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > buf.length) {
        throw new Error(`损坏的 ZIP 数据块越界: ${name}`);
      }

      // 保持原始压缩字节引用（未修改部件回写时直接零拷贝拼装）
      const compressedData = Buffer.from(buf.subarray(dataStart, dataEnd));
      entries.push({
        name,
        versionMadeBy,
        versionNeeded,
        flags,
        method,
        dosTime,
        dosDate,
        crc,
        compressedData,
        uncompressedSize,
        internalAttrs,
        externalAttrs,
        comment,
        dirty: false,
      });
    }

    return new LosslessZipArchive(entries, zipComment);
  }

  has(name) {
    return this.byName.has(name);
  }

  listNames() {
    return this.entries.map((e) => e.name);
  }

  readBuffer(name) {
    const entry = this.byName.get(name);
    if (!entry) return null;
    if (entry.method === 0) {
      return Buffer.from(entry.compressedData);
    }
    if (entry.method === 8) {
      return zlib.inflateRawSync(entry.compressedData);
    }
    throw new Error(`不支持的 ZIP 压缩算法 (method=${entry.method}): ${name}`);
  }

  readText(name) {
    const buf = this.readBuffer(name);
    if (!buf) return null;
    // 移除可能存在的 UTF-8 BOM
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      return buf.subarray(3).toString('utf8');
    }
    return buf.toString('utf8');
  }

  writeText(name, text) {
    this.writeBuffer(name, Buffer.from(String(text), 'utf8'));
  }

  writeBuffer(name, rawBuf) {
    const uncompressed = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf);
    const crcVal = crc32(uncompressed);
    const compressed = zlib.deflateRawSync(uncompressed, { level: 6 });
    const { dosTime, dosDate } = nowDosDateTime();
    const hasNonAscii = /[^\x00-\x7f]/.test(name);

    const existing = this.byName.get(name);
    if (existing) {
      existing.method = 8;
      existing.flags = (existing.flags & ~0x0008) | (hasNonAscii ? 0x0800 : 0);
      existing.versionNeeded = Math.max(existing.versionNeeded || 20, 20);
      existing.dosTime = dosTime;
      existing.dosDate = dosDate;
      existing.crc = crcVal;
      existing.compressedData = compressed;
      existing.uncompressedSize = uncompressed.length;
      existing.dirty = true;
    } else {
      const created = {
        name,
        versionMadeBy: 20,
        versionNeeded: 20,
        flags: hasNonAscii ? 0x0800 : 0,
        method: 8,
        dosTime,
        dosDate,
        crc: crcVal,
        compressedData: compressed,
        uncompressedSize: uncompressed.length,
        internalAttrs: 0,
        externalAttrs: 0,
        comment: Buffer.alloc(0),
        dirty: true,
      };
      this.entries.push(created);
      this.byName.set(name, created);
    }
  }

  delete(name) {
    const idx = this.entries.findIndex((e) => e.name === name);
    if (idx < 0) return false;
    this.entries.splice(idx, 1);
    this.byName.delete(name);
    return true;
  }

  toBuffer() {
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    for (const entry of this.entries) {
      const nameBuf = Buffer.from(entry.name, 'utf8');
      const hasNonAscii = /[^\x00-\x7f]/.test(entry.name);
      // 清除 bit 3 (Data Descriptor)，因为我们在 Local Header 中已经写入完整精确的 CRC 与长度
      const cleanFlags = (entry.flags & ~0x0008) | (hasNonAscii ? 0x0800 : 0);
      const compLen = entry.compressedData.length;

      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(SIG_LOCAL_FILE, 0);
      localHeader.writeUInt16LE(entry.versionNeeded || 20, 4);
      localHeader.writeUInt16LE(cleanFlags, 6);
      localHeader.writeUInt16LE(entry.method, 8);
      localHeader.writeUInt16LE(entry.dosTime, 10);
      localHeader.writeUInt16LE(entry.dosDate, 12);
      localHeader.writeUInt32LE(entry.crc >>> 0, 14);
      localHeader.writeUInt32LE(compLen >>> 0, 18);
      localHeader.writeUInt32LE(entry.uncompressedSize >>> 0, 22);
      localHeader.writeUInt16LE(nameBuf.length, 26);
      localHeader.writeUInt16LE(0, 28); // extraLen = 0（清晰无冗余）

      const localHeaderOffset = offset;
      localChunks.push(localHeader, nameBuf, entry.compressedData);
      offset += 30 + nameBuf.length + compLen;

      const commentBuf = entry.comment || Buffer.alloc(0);
      const centralHeader = Buffer.alloc(46);
      centralHeader.writeUInt32LE(SIG_CENTRAL_DIR, 0);
      centralHeader.writeUInt16LE(entry.versionMadeBy || 20, 4);
      centralHeader.writeUInt16LE(entry.versionNeeded || 20, 6);
      centralHeader.writeUInt16LE(cleanFlags, 8);
      centralHeader.writeUInt16LE(entry.method, 10);
      centralHeader.writeUInt16LE(entry.dosTime, 12);
      centralHeader.writeUInt16LE(entry.dosDate, 14);
      centralHeader.writeUInt32LE(entry.crc >>> 0, 16);
      centralHeader.writeUInt32LE(compLen >>> 0, 20);
      centralHeader.writeUInt32LE(entry.uncompressedSize >>> 0, 24);
      centralHeader.writeUInt16LE(nameBuf.length, 28);
      centralHeader.writeUInt16LE(0, 30); // extraLen
      centralHeader.writeUInt16LE(commentBuf.length, 32);
      centralHeader.writeUInt16LE(0, 34); // disk number
      centralHeader.writeUInt16LE(entry.internalAttrs || 0, 36);
      centralHeader.writeUInt32LE(entry.externalAttrs >>> 0, 38);
      centralHeader.writeUInt32LE(localHeaderOffset >>> 0, 42);

      centralChunks.push(centralHeader, nameBuf, commentBuf);
    }

    const centralDirBuf = Buffer.concat(centralChunks);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(SIG_EOCD, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(this.entries.length, 8);
    eocd.writeUInt16LE(this.entries.length, 10);
    eocd.writeUInt32LE(centralDirBuf.length >>> 0, 12);
    eocd.writeUInt32LE(offset >>> 0, 16);
    eocd.writeUInt16LE(this.zipComment.length, 20);

    return Buffer.concat([...localChunks, centralDirBuf, eocd, this.zipComment]);
  }
}

// ─── 3. 引号感知的轻量严谨 XML 扫描与转义工具 ───────────────────────────────

function sanitizeXmlString(str) {
  // 过滤 XML 1.0 非法控制字符（保留 \t=0x09, \n=0x0A, \r=0x0D）
  return String(str ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');
}

function escapeXmlText(str) {
  return sanitizeXmlString(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttr(str) {
  return escapeXmlText(str).replace(/"/g, '&quot;');
}

function decodeXmlEntities(str) {
  if (!str || !str.includes('&')) return str || '';
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

/**
 * 从 pos 位置扫描一个 XML 标签 `<...>` 的结束 `>` 下标（严格跳过双引号/单引号属性值内的 `>`）。
 */
function findTagClose(xml, startPos) {
  let quote = '';
  for (let i = startPos + 1; i < xml.length; i++) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function isSelfClosingTag(tagStr) {
  for (let i = tagStr.length - 2; i >= 1; i--) {
    const ch = tagStr[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') continue;
    return ch === '/';
  }
  return false;
}

function parseXmlAttributes(openTag) {
  const attrs = new Map();
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = re.exec(openTag); m; m = re.exec(openTag)) {
    attrs.set(m[1], decodeXmlEntities(m[2] ?? m[3] ?? ''));
  }
  return attrs;
}

function getXmlAttr(openTag, attrName) {
  const re = new RegExp(`(?:^|\\s)${attrName.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const m = re.exec(openTag);
  return m ? decodeXmlEntities(m[1] ?? m[2] ?? '') : undefined;
}

function setXmlAttr(openTag, attrName, value) {
  const escapedName = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(\\s${escapedName}\\s*=\\s*)(?:"[^"]*"|'[^']*')`);
  if (value === null || value === undefined) {
    return openTag.replace(re, '');
  }
  const encoded = escapeXmlAttr(String(value));
  if (re.test(openTag)) {
    return openTag.replace(re, `$1"${encoded}"`);
  }
  const selfClose = isSelfClosingTag(openTag);
  if (selfClose) {
    return openTag.replace(/\s*\/\s*>$/, ` ${attrName}="${encoded}"/>`);
  }
  return openTag.replace(/>$/, ` ${attrName}="${encoded}">`);
}

/**
 * 在 xml[searchFrom..searchEnd) 内查找指定本地标签名（兼容命名空间前缀，如 `row` 或 `x:row`）的所有顶层同级元素。
 * 返回 Array<{ start, end, openEnd, closeStart, selfClosing, openTag }>。
 */
function scanElementsByLocalName(xml, localName, searchFrom = 0, searchEnd = xml.length) {
  const results = [];
  let i = searchFrom;
  while (i < searchEnd) {
    const lt = xml.indexOf('<', i);
    if (lt < 0 || lt >= searchEnd) break;

    const nextCh = xml[lt + 1];
    if (nextCh === '!' || nextCh === '?') {
      if (xml.startsWith('<!--', lt)) {
        const cEnd = xml.indexOf('-->', lt + 4);
        i = cEnd >= 0 ? cEnd + 3 : searchEnd;
      } else if (xml.startsWith('<![CDATA[', lt)) {
        const cdEnd = xml.indexOf(']]>', lt + 9);
        i = cdEnd >= 0 ? cdEnd + 3 : searchEnd;
      } else {
        const gt = findTagClose(xml, lt);
        i = gt >= 0 ? gt + 1 : searchEnd;
      }
      continue;
    }

    const gt = findTagClose(xml, lt);
    if (gt < 0) break;

    if (nextCh === '/') {
      i = gt + 1;
      continue;
    }

    // 解析标签名
    let nameEnd = lt + 1;
    while (nameEnd < gt) {
      const c = xml[nameEnd];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '/') break;
      nameEnd++;
    }
    const fullTagName = xml.slice(lt + 1, nameEnd);
    const colonIdx = fullTagName.indexOf(':');
    const tagLocal = colonIdx >= 0 ? fullTagName.slice(colonIdx + 1) : fullTagName;

    if (tagLocal !== localName) {
      i = gt + 1;
      continue;
    }

    const openTag = xml.slice(lt, gt + 1);
    if (isSelfClosingTag(openTag)) {
      results.push({
        start: lt,
        end: gt + 1,
        openEnd: gt + 1,
        closeStart: gt + 1,
        selfClosing: true,
        openTag,
      });
      i = gt + 1;
      continue;
    }

    // 查找匹配的闭合标签（处理极少见的同名嵌套）
    let depth = 1;
    let cursor = gt + 1;
    let closeStart = -1;
    let closeEnd = -1;
    while (cursor < searchEnd && depth > 0) {
      const subLt = xml.indexOf('<', cursor);
      if (subLt < 0 || subLt >= searchEnd) break;
      if (xml.startsWith('<!--', subLt)) {
        const cEnd = xml.indexOf('-->', subLt + 4);
        cursor = cEnd >= 0 ? cEnd + 3 : searchEnd;
        continue;
      }
      if (xml.startsWith('<![CDATA[', subLt)) {
        const cdEnd = xml.indexOf(']]>', subLt + 9);
        cursor = cdEnd >= 0 ? cdEnd + 3 : searchEnd;
        continue;
      }
      const subGt = findTagClose(xml, subLt);
      if (subGt < 0) break;

      const isClose = xml[subLt + 1] === '/';
      const nStart = isClose ? subLt + 2 : subLt + 1;
      let nEnd = nStart;
      while (nEnd < subGt) {
        const c = xml[nEnd];
        if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '/') break;
        nEnd++;
      }
      const subName = xml.slice(nStart, nEnd);
      if (subName === fullTagName) {
        if (isClose) {
          depth--;
          if (depth === 0) {
            closeStart = subLt;
            closeEnd = subGt + 1;
            break;
          }
        } else if (!isSelfClosingTag(xml.slice(subLt, subGt + 1))) {
          depth++;
        }
      }
      cursor = subGt + 1;
    }

    if (closeStart < 0) {
      throw new Error(`XML 结构损坏：标签 <${fullTagName}> 未找到闭合标签`);
    }

    results.push({
      start: lt,
      end: closeEnd,
      openEnd: gt + 1,
      closeStart,
      selfClosing: false,
      openTag,
    });
    i = closeEnd;
  }
  return results;
}

// ─── 4. A1 单元格坐标与公式相对引用平移 ─────────────────────────────────────

function colIndexToLetter(col1Based) {
  if (!Number.isInteger(col1Based) || col1Based < 1 || col1Based > MAX_EXCEL_COL) {
    throw new Error(`列号超出 Excel 范围 (1..16384): ${col1Based}`);
  }
  let n = col1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function colLetterToIndex(letters) {
  let n = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    n = n * 26 + (upper.charCodeAt(i) - 64);
  }
  return n;
}

function parseCellRef(ref) {
  const m = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d*)$/.exec(String(ref || '').trim());
  if (!m) return null;
  const col = colLetterToIndex(m[2]);
  const row = Number(m[4]);
  if (col < 1 || col > MAX_EXCEL_COL || row < 1 || row > MAX_EXCEL_ROW) return null;
  return {
    absCol: m[1] === '$',
    col,
    absRow: m[3] === '$',
    row,
  };
}

function formatCellRef(col, row, absCol = false, absRow = false) {
  return `${absCol ? '$' : ''}${colIndexToLetter(col)}${absRow ? '$' : ''}${row}`;
}

/**
 * 平移公式中的相对 A1 坐标（用于复制模板行或展开 Shared Formula 从属单元格）。
 * 自动跳过双引号字符串常量 `"..."`、单引号 Sheet 名 `'Sheet 1'!` 与函数名 `LOG10(`。
 */
function translateFormulaReferences(formula, deltaRow, deltaCol) {
  if (!formula || (deltaRow === 0 && deltaCol === 0)) return formula;
  let out = '';
  let i = 0;
  const len = formula.length;

  while (i < len) {
    const ch = formula[i];
    // 跳过字符串字面量 "..."
    if (ch === '"') {
      let end = i + 1;
      while (end < len) {
        if (formula[end] === '"') {
          if (end + 1 < len && formula[end + 1] === '"') {
            end += 2;
            continue;
          }
          end++;
          break;
        }
        end++;
      }
      out += formula.slice(i, end);
      i = end;
      continue;
    }
    // 跳过单引号工作表名 '...'
    if (ch === "'") {
      let end = i + 1;
      while (end < len) {
        if (formula[end] === "'") {
          if (end + 1 < len && formula[end + 1] === "'") {
            end += 2;
            continue;
          }
          end++;
          break;
        }
        end++;
      }
      out += formula.slice(i, end);
      i = end;
      continue;
    }

    // 匹配可能的 A1 引用（确保前一个字符不是标识符字母数字或点号）
    const prevCh = i > 0 ? formula[i - 1] : '';
    if (!/[A-Za-z0-9_\\.]/.test(prevCh)) {
      const sub = formula.slice(i);
      const m = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d*)/.exec(sub);
      if (m) {
        const afterIdx = i + m[0].length;
        const nextCh = afterIdx < len ? formula[afterIdx] : '';
        // 排除函数名（如 LOG10(）、Sheet 前缀（如 Sheet1!）或更长标识符
        if (nextCh !== '(' && nextCh !== '!' && !/[A-Za-z0-9_.]/.test(nextCh)) {
          const col = colLetterToIndex(m[2]);
          const row = Number(m[4]);
          if (col >= 1 && col <= MAX_EXCEL_COL && row >= 1 && row <= MAX_EXCEL_ROW) {
            const absCol = m[1] === '$';
            const absRow = m[3] === '$';
            const nextCol = absCol ? col : col + deltaCol;
            const nextRow = absRow ? row : row + deltaRow;
            if (nextCol >= 1 && nextCol <= MAX_EXCEL_COL && nextRow >= 1 && nextRow <= MAX_EXCEL_ROW) {
              out += formatCellRef(nextCol, nextRow, absCol, absRow);
              i = afterIdx;
              continue;
            }
          }
        }
      }
    }

    out += ch;
    i++;
  }
  return out;
}

// ─── 5. SharedStringsTable (xl/sharedStrings.xml) 无损增量维护器 ────────────

class SharedStringsTable {
  constructor(rawXml) {
    this.exists = typeof rawXml === 'string' && rawXml.length > 0;
    this.dirty = false;
    this.nsPrefix = '';
    this.rawItems = []; // 原样保留全部既有 <si>...</si> XML（含富文本 <r> 与拼音 <rPh>）
    this.plainTexts = []; // 每个索引对应的拼接纯文本（供只读提取）
    this.plainToIndex = new Map(); // 仅映射纯 <si><t>...</t></si> 项，避免误把普通字符串指到富文本项
    this.headerXml = '';
    this.footerXml = '</sst>';
    this.totalRefCount = 0;

    if (this.exists) {
      this._parse(rawXml);
    } else {
      this.headerXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="0" uniqueCount="0">';
      this.footerXml = '</sst>';
    }
  }

  _parse(xml) {
    const sstMatch = /<([A-Za-z0-9_]+:)?sst\b[^>]*>/.exec(xml);
    if (!sstMatch) {
      throw new Error('损坏的 xl/sharedStrings.xml：缺少 <sst> 根节点');
    }
    this.nsPrefix = sstMatch[1] || '';
    const openEnd = sstMatch.index + sstMatch[0].length;
    const closeTag = `</${this.nsPrefix}sst>`;
    const closeStart = xml.lastIndexOf(closeTag);
    if (closeStart < 0) {
      // 自闭合空 <sst .../>
      this.headerXml = sstMatch[0].replace(/\s*\/\s*>$/, '>');
      this.footerXml = closeTag;
      return;
    }

    this.headerXml = xml.slice(0, openEnd);
    this.footerXml = xml.slice(closeStart);
    const countAttr = Number(getXmlAttr(sstMatch[0], 'count'));
    this.totalRefCount = Number.isFinite(countAttr) && countAttr >= 0 ? countAttr : 0;

    const siNodes = scanElementsByLocalName(xml, 'si', openEnd, closeStart);
    for (let idx = 0; idx < siNodes.length; idx++) {
      const node = siNodes[idx];
      const rawSi = xml.slice(node.start, node.end);
      this.rawItems.push(rawSi);

      const inner = node.selfClosing ? '' : xml.slice(node.openEnd, node.closeStart);
      const hasRichRuns = scanElementsByLocalName(inner, 'r').length > 0;
      const hasPhonetic = scanElementsByLocalName(inner, 'rPh').length > 0;

      if (!hasRichRuns && !hasPhonetic) {
        const tNodes = scanElementsByLocalName(inner, 't');
        const text = tNodes.length === 1 && !tNodes[0].selfClosing
          ? decodeXmlEntities(inner.slice(tNodes[0].openEnd, tNodes[0].closeStart))
          : '';
        this.plainTexts.push(text);
        if (!this.plainToIndex.has(text)) {
          this.plainToIndex.set(text, idx);
        }
      } else {
        // 提取富文本各 <r><t>...</t></r> 的拼接纯文本（排除 <rPh> 注音文本！）
        const rNodes = scanElementsByLocalName(inner, 'r');
        const parts = [];
        for (const r of rNodes) {
          const rInner = r.selfClosing ? '' : inner.slice(r.openEnd, r.closeStart);
          const tNodes = scanElementsByLocalName(rInner, 't');
          for (const t of tNodes) {
            if (!t.selfClosing) {
              parts.push(decodeXmlEntities(rInner.slice(t.openEnd, t.closeStart)));
            }
          }
        }
        this.plainTexts.push(parts.join(''));
      }
    }
  }

  getText(index) {
    return this.plainTexts[index] ?? '';
  }

  intern(rawStr) {
    const clean = sanitizeXmlString(rawStr);
    this.totalRefCount += 1;
    const hit = this.plainToIndex.get(clean);
    if (hit !== undefined) {
      return hit;
    }
    const idx = this.rawItems.length;
    const preserve = /^[\s]|[\s]$|[\r\n\t]/.test(clean) ? ' xml:space="preserve"' : '';
    const p = this.nsPrefix;
    const siXml = `<${p}si><${p}t${preserve}>${escapeXmlText(clean)}</${p}t></${p}si>`;
    this.rawItems.push(siXml);
    this.plainTexts.push(clean);
    this.plainToIndex.set(clean, idx);
    this.dirty = true;
    this.exists = true;
    return idx;
  }

  toXml() {
    let updatedHeader = this.headerXml;
    const sstTagMatch = /<([A-Za-z0-9_]+:)?sst\b[^>]*>/.exec(updatedHeader);
    if (sstTagMatch) {
      let tag = sstTagMatch[0];
      tag = setXmlAttr(tag, 'count', Math.max(this.totalRefCount, this.rawItems.length));
      tag = setXmlAttr(tag, 'uniqueCount', this.rawItems.length);
      updatedHeader = updatedHeader.slice(0, sstTagMatch.index) + tag + updatedHeader.slice(sstTagMatch.index + sstTagMatch[0].length);
    }
    return updatedHeader + this.rawItems.join('') + this.footerXml;
  }
}

// ─── 6. 工作簿路由解析（Sheet 名称 -> xl/worksheets/sheetN.xml） ────────────

function resolveWorkbookSheets(archive) {
  const wbXml = archive.readText('xl/workbook.xml');
  if (!wbXml) throw new Error('无效的 XLSX/XLSM 文件：缺少 xl/workbook.xml');
  const relsXml = archive.readText('xl/_rels/workbook.xml.rels') || '';

  const relTargetById = new Map();
  const relNodes = scanElementsByLocalName(relsXml, 'Relationship');
  for (const r of relNodes) {
    const id = getXmlAttr(r.openTag, 'Id');
    const target = getXmlAttr(r.openTag, 'Target');
    if (id && target) {
      let normalized = target.replace(/\\/g, '/');
      if (normalized.startsWith('/')) {
        normalized = normalized.slice(1);
      } else {
        normalized = path.posix.normalize(`xl/${normalized}`);
      }
      relTargetById.set(id, normalized);
    }
  }

  const sheets = [];
  const sheetNodes = scanElementsByLocalName(wbXml, 'sheet');
  for (const node of sheetNodes) {
    const attrs = parseXmlAttributes(node.openTag);
    const name = attrs.get('name') || '';
    const sheetId = attrs.get('sheetId') || '';
    let rId = '';
    for (const [k, v] of attrs.entries()) {
      if (k === 'r:id' || k.endsWith(':id')) {
        rId = v;
        break;
      }
    }
    const partPath = relTargetById.get(rId) || '';
    if (name && partPath && archive.has(partPath)) {
      sheets.push({ name, sheetId, rId, partPath });
    }
  }
  return sheets;
}

function ensureSharedStringsRegistered(archive) {
  // 1. xl/_rels/workbook.xml.rels
  const relsPath = 'xl/_rels/workbook.xml.rels';
  const relsXml = archive.readText(relsPath);
  if (relsXml && !relsXml.includes('relationships/sharedStrings')) {
    const existingIds = new Set(
      scanElementsByLocalName(relsXml, 'Relationship')
        .map((n) => getXmlAttr(n.openTag, 'Id'))
        .filter(Boolean),
    );
    let n = 1;
    while (existingIds.has(`rId${n}`)) n++;
    const relTag = `<Relationship Id="rId${n}" Type="${SST_REL_TYPE}" Target="sharedStrings.xml"/>`;
    const patchedRels = relsXml.replace(/<\/([A-Za-z0-9_]+:)?Relationships\s*>/, `${relTag}$&`);
    archive.writeText(relsPath, patchedRels);
  }

  // 2. [Content_Types].xml
  const ctPath = '[Content_Types].xml';
  const ctXml = archive.readText(ctPath);
  if (ctXml && !ctXml.includes('/xl/sharedStrings.xml')) {
    const overrideTag = `<Override PartName="/xl/sharedStrings.xml" ContentType="${SST_CONTENT_TYPE}"/>`;
    const patchedCt = ctXml.replace(/<\/([A-Za-z0-9_]+:)?Types\s*>/, `${overrideTag}$&`);
    archive.writeText(ctPath, patchedCt);
  }
}

function invalidateCalcChainAndEnableFullCalc(archive) {
  // 1. 移除可选缓存 xl/calcChain.xml，防止单元格从公式变常量或新增公式后 Excel 报修复提示
  if (archive.delete('xl/calcChain.xml')) {
    const relsPath = 'xl/_rels/workbook.xml.rels';
    const relsXml = archive.readText(relsPath);
    if (relsXml) {
      const relNodes = scanElementsByLocalName(relsXml, 'Relationship');
      let nextRels = relsXml;
      for (let i = relNodes.length - 1; i >= 0; i--) {
        const node = relNodes[i];
        const type = getXmlAttr(node.openTag, 'Type') || '';
        const target = getXmlAttr(node.openTag, 'Target') || '';
        if (type.endsWith('/calcChain') || target.includes('calcChain.xml')) {
          nextRels = nextRels.slice(0, node.start) + nextRels.slice(node.end);
        }
      }
      if (nextRels !== relsXml) archive.writeText(relsPath, nextRels);
    }

    const ctPath = '[Content_Types].xml';
    const ctXml = archive.readText(ctPath);
    if (ctXml) {
      const ovNodes = scanElementsByLocalName(ctXml, 'Override');
      let nextCt = ctXml;
      for (let i = ovNodes.length - 1; i >= 0; i--) {
        const node = ovNodes[i];
        const partName = getXmlAttr(node.openTag, 'PartName') || '';
        if (partName.toLowerCase().endsWith('/calcchain.xml')) {
          nextCt = nextCt.slice(0, node.start) + nextCt.slice(node.end);
        }
      }
      if (nextCt !== ctXml) archive.writeText(ctPath, nextCt);
    }
  }

  // 2. 标记 workbook.xml <calcPr fullCalcOnLoad="1"/>，确保依赖修改单元格的公式在打开时立即重算
  const wbXml = archive.readText('xl/workbook.xml');
  if (wbXml) {
    const calcNodes = scanElementsByLocalName(wbXml, 'calcPr');
    if (calcNodes.length > 0) {
      const cNode = calcNodes[0];
      const updatedTag = setXmlAttr(cNode.openTag, 'fullCalcOnLoad', '1');
      if (updatedTag !== cNode.openTag) {
        archive.writeText(
          'xl/workbook.xml',
          wbXml.slice(0, cNode.start) + updatedTag + wbXml.slice(cNode.openEnd),
        );
      }
    } else {
      // 按 ECMA-376 CT_Workbook XSD 顺序，在 pivotCaches / extLst / </workbook> 之前补入 <calcPr fullCalcOnLoad="1"/>
      const rootMatch = /<([A-Za-z0-9_]+:)?workbook\b/.exec(wbXml);
      const p = rootMatch?.[1] || '';
      const calcTag = `<${p}calcPr calcId="171027" fullCalcOnLoad="1"/>`;
      let insertPos = -1;
      for (const tailLocal of ['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'webPublishing', 'fileRecoveryPr', 'extLst']) {
        const hits = scanElementsByLocalName(wbXml, tailLocal);
        if (hits.length > 0) {
          insertPos = hits[0].start;
          break;
        }
      }
      if (insertPos < 0) {
        insertPos = wbXml.lastIndexOf(`</${p}workbook>`);
      }
      if (insertPos > 0) {
        archive.writeText('xl/workbook.xml', wbXml.slice(0, insertPos) + calcTag + wbXml.slice(insertPos));
      }
    }
  }
}

// ─── 7. 工作表 `<sheetData>` 外科手术修改核心 ────────────────────────────────

function extractParsedCellDetails(xml, cellNode, nsPrefix) {
  const ref = (getXmlAttr(cellNode.openTag, 'r') || '').toUpperCase();
  const parsedRef = parseCellRef(ref);
  const styleAttr = getXmlAttr(cellNode.openTag, 's');
  const typeAttr = getXmlAttr(cellNode.openTag, 't') || '';
  const inner = cellNode.selfClosing ? '' : xml.slice(cellNode.openEnd, cellNode.closeStart);

  let formulaNode = null;
  let formulaText = null;
  let formulaType = '';
  let sharedIndex = undefined;
  let sharedRange = undefined;

  const fNodes = scanElementsByLocalName(inner, 'f');
  if (fNodes.length > 0) {
    formulaNode = fNodes[0];
    formulaType = getXmlAttr(formulaNode.openTag, 't') || '';
    sharedIndex = getXmlAttr(formulaNode.openTag, 'si');
    sharedRange = getXmlAttr(formulaNode.openTag, 'ref');
    formulaText = formulaNode.selfClosing ? '' : decodeXmlEntities(inner.slice(formulaNode.openEnd, formulaNode.closeStart));
  }

  const vNodes = scanElementsByLocalName(inner, 'v');
  const rawV = vNodes.length > 0 && !vNodes[0].selfClosing
    ? decodeXmlEntities(inner.slice(vNodes[0].openEnd, vNodes[0].closeStart))
    : null;

  return {
    ref,
    col: parsedRef?.col || 0,
    row: parsedRef?.row || 0,
    styleAttr,
    typeAttr,
    hasFormula: Boolean(formulaNode),
    formulaText,
    formulaType,
    sharedIndex,
    sharedRange,
    rawV,
    rawXml: xml.slice(cellNode.start, cellNode.end),
    nsPrefix,
  };
}

function buildCellXml({ col, row, styleAttr, value, sst, nsPrefix = '' }) {
  const p = nsPrefix;
  const ref = `${colIndexToLetter(col)}${row}`;
  const sPart = styleAttr !== undefined && styleAttr !== null && styleAttr !== ''
    ? ` s="${escapeXmlAttr(styleAttr)}"`
    : '';

  // 空单元格：若有样式（边框/底色）则保留空样式标签避免破坏表格线框，无样式则直接省略
  if (value === null || value === undefined || value === '') {
    return sPart ? `<${p}c r="${ref}"${sPart}/>` : '';
  }

  // 公式对象 { formula: 'SUM(A3:C3)', result?: ... }
  if (typeof value === 'object' && !(value instanceof Date) && typeof value.formula === 'string') {
    const cleanFormula = sanitizeXmlString(value.formula).trim().replace(/^=/, '');
    const res = value.result;
    if (typeof res === 'number' && Number.isFinite(res)) {
      return `<${p}c r="${ref}"${sPart}><${p}f>${escapeXmlText(cleanFormula)}</${p}f><${p}v>${String(res)}</${p}v></${p}c>`;
    }
    if (typeof res === 'boolean') {
      return `<${p}c r="${ref}"${sPart} t="b"><${p}f>${escapeXmlText(cleanFormula)}</${p}f><${p}v>${res ? '1' : '0'}</${p}v></${p}c>`;
    }
    if (typeof res === 'string' && res !== '') {
      return `<${p}c r="${ref}"${sPart} t="str"><${p}f>${escapeXmlText(cleanFormula)}</${p}f><${p}v>${escapeXmlText(res)}</${p}v></${p}c>`;
    }
    return `<${p}c r="${ref}"${sPart}><${p}f>${escapeXmlText(cleanFormula)}</${p}f></${p}c>`;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return sPart ? `<${p}c r="${ref}"${sPart}/>` : '';
    }
    return `<${p}c r="${ref}"${sPart}><${p}v>${String(value)}</${p}v></${p}c>`;
  }

  if (typeof value === 'boolean') {
    return `<${p}c r="${ref}"${sPart} t="b"><${p}v>${value ? '1' : '0'}</${p}v></${p}c>`;
  }

  const strVal = value instanceof Date
    ? value.toISOString().replace('T', ' ').slice(0, 19)
    : String(value);

  if (strVal === '') {
    return sPart ? `<${p}c r="${ref}"${sPart}/>` : '';
  }

  const sstIdx = sst.intern(strVal);
  return `<${p}c r="${ref}"${sPart} t="s"><${p}v>${sstIdx}</${p}v></${p}c>`;
}

function parseColumnDefaultStyles(sheetXml) {
  const colStyles = new Map();
  const colsBlocks = scanElementsByLocalName(sheetXml, 'cols');
  if (colsBlocks.length === 0 || colsBlocks[0].selfClosing) return colStyles;
  const inner = sheetXml.slice(colsBlocks[0].openEnd, colsBlocks[0].closeStart);
  const colNodes = scanElementsByLocalName(inner, 'col');
  for (const c of colNodes) {
    const min = Number(getXmlAttr(c.openTag, 'min'));
    const max = Number(getXmlAttr(c.openTag, 'max'));
    const style = getXmlAttr(c.openTag, 'style');
    if (style !== undefined && Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max >= min) {
      for (let col = min; col <= Math.min(max, 512); col++) {
        colStyles.set(col, style);
      }
    }
  }
  return colStyles;
}

/**
 * 对单张工作表 XML 执行无损外科手术补丁。
 *
 * @param {string} sheetXml 原始工作表 XML
 * @param {SharedStringsTable} sst 共享字符串表
 * @param {{
 *   cellUpdates?: Array<{ row: number, col: number, value: any }>,
 *   appendRows?: Array<{ row: number, totalCols?: number, fields: Array<{ col: number, value: any }> }>,
 *   cloneRows?: Array<{ row: number, templateRow: number, totalCols?: number, overrides: Array<{ col: number, value: any }> }>,
 *   rowHeights?: Array<{ row: number, heightPt: number | null, hidden?: boolean }>,
 *   styleTemplateRow?: number,
 * }} plan
 */
function patchWorksheetXml(sheetXml, sst, plan) {
  const rootMatch = /<([A-Za-z0-9_]+:)?worksheet\b/.exec(sheetXml);
  if (!rootMatch) {
    throw new Error('损坏的工作表 XML：缺少 <worksheet> 根节点');
  }
  const nsPrefix = rootMatch[1] || '';

  const sdNodes = scanElementsByLocalName(sheetXml, 'sheetData');
  if (sdNodes.length === 0) {
    throw new Error('损坏的工作表 XML：缺少 <sheetData> 节点');
  }
  const sdNode = sdNodes[0];
  const sdInner = sdNode.selfClosing ? '' : sheetXml.slice(sdNode.openEnd, sdNode.closeStart);

  const colDefaultStyles = parseColumnDefaultStyles(sheetXml);
  const rowNodes = scanElementsByLocalName(sdInner, 'row');

  /** @type {Map<number, { rowNum: number, openTag: string, rawXml: string, innerXml: string, selfClosing: boolean, parsedCells: Map<number, any> | null }>} */
  const rowsByNum = new Map();
  /** @type {Map<string, { masterRow: number, masterCol: number, formulaText: string }>} */
  const sharedFormulaMasters = new Map();
  /** @type {Map<string, Array<{ rowNum: number, colNum: number }>>} */
  const sharedFormulaFollowers = new Map();

  let maxExistingRow = 1;
  let maxExistingCol = 1;

  for (const rn of rowNodes) {
    const rAttr = Number(getXmlAttr(rn.openTag, 'r'));
    if (!Number.isInteger(rAttr) || rAttr < 1) continue;
    if (rAttr > maxExistingRow) maxExistingRow = rAttr;
    const rawRowXml = sdInner.slice(rn.start, rn.end);
    const innerRowXml = rn.selfClosing ? '' : sdInner.slice(rn.openEnd, rn.closeStart);
    rowsByNum.set(rAttr, {
      rowNum: rAttr,
      openTag: rn.openTag,
      rawXml: rawRowXml,
      innerXml: innerRowXml,
      selfClosing: rn.selfClosing,
      parsedCells: null,
    });

    // 快速检测本行是否含共享公式（仅在包含 t="shared" 字样时才细扫，保持毫秒级性能）
    if (innerRowXml.includes('shared')) {
      const cells = ensureRowParsed(rowsByNum.get(rAttr), nsPrefix);
      for (const [colNum, cInfo] of cells.entries()) {
        if (colNum > maxExistingCol) maxExistingCol = colNum;
        if (cInfo.formulaType === 'shared' && cInfo.sharedIndex !== undefined) {
          if (cInfo.formulaText) {
            sharedFormulaMasters.set(cInfo.sharedIndex, {
              masterRow: rAttr,
              masterCol: colNum,
              formulaText: cInfo.formulaText,
            });
          } else {
            const list = sharedFormulaFollowers.get(cInfo.sharedIndex) || [];
            list.push({ rowNum: rAttr, colNum });
            sharedFormulaFollowers.set(cInfo.sharedIndex, list);
          }
        }
      }
    }
  }

  function ensureRowParsed(rowRec, prefix) {
    if (rowRec.parsedCells) return rowRec.parsedCells;
    const map = new Map();
    if (!rowRec.selfClosing && rowRec.innerXml) {
      const cNodes = scanElementsByLocalName(rowRec.innerXml, 'c');
      for (const cn of cNodes) {
        const info = extractParsedCellDetails(rowRec.innerXml, cn, prefix);
        if (info.col >= 1) {
          map.set(info.col, info);
          if (info.col > maxExistingCol) maxExistingCol = info.col;
        }
      }
    }
    rowRec.parsedCells = map;
    return map;
  }

  // 查找模板数据行样式（用于新增行或原本缺失的空白单元格继承列样式与行高）
  const fallbackTemplateRowNum = (() => {
    if (plan.styleTemplateRow && rowsByNum.has(plan.styleTemplateRow)) {
      return plan.styleTemplateRow;
    }
    let maxR = 0;
    for (const r of rowsByNum.keys()) {
      if (r > maxR) maxR = r;
    }
    return maxR;
  })();

  const templateRowRec = fallbackTemplateRowNum ? rowsByNum.get(fallbackTemplateRowNum) : null;
  const templateRowCells = templateRowRec ? ensureRowParsed(templateRowRec, nsPrefix) : new Map();

  function inferCellStyle(rowRec, colNum) {
    const cells = rowRec ? ensureRowParsed(rowRec, nsPrefix) : null;
    const existing = cells?.get(colNum);
    if (existing?.styleAttr !== undefined) return existing.styleAttr;
    const tplCell = templateRowCells.get(colNum);
    if (tplCell?.styleAttr !== undefined) return tplCell.styleAttr;
    if (rowRec) {
      const rowS = getXmlAttr(rowRec.openTag, 's');
      if (rowS !== undefined) return rowS;
    }
    return colDefaultStyles.get(colNum);
  }

  const dirtyRows = new Set();

  // 若某个被覆写的单元格恰好是 Shared Formula Master，提前将其所有从属单元格展开为独立平移公式
  function guardSharedFormulaMasterOverwrite(rowNum, colNum) {
    const rowRec = rowsByNum.get(rowNum);
    if (!rowRec) return;
    const cells = ensureRowParsed(rowRec, nsPrefix);
    const cell = cells.get(colNum);
    if (!cell || cell.formulaType !== 'shared' || !cell.formulaText || cell.sharedIndex === undefined) {
      return;
    }
    const si = cell.sharedIndex;
    const master = sharedFormulaMasters.get(si);
    const followers = sharedFormulaFollowers.get(si) || [];
    if (!master) return;

    for (const fol of followers) {
      const fRow = rowsByNum.get(fol.rowNum);
      if (!fRow) continue;
      const fCells = ensureRowParsed(fRow, nsPrefix);
      const fCell = fCells.get(fol.colNum);
      if (!fCell || fCell.formulaType !== 'shared' || fCell.sharedIndex !== si) continue;

      const translated = translateFormulaReferences(
        master.formulaText,
        fol.rowNum - master.masterRow,
        fol.colNum - master.masterCol,
      );
      let cachedResult = undefined;
      if (fCell.rawV !== null) {
        if (fCell.typeAttr === 'b') cachedResult = fCell.rawV === '1';
        else if (fCell.typeAttr === 'str') cachedResult = fCell.rawV;
        else if (fCell.typeAttr === '' || fCell.typeAttr === 'n') {
          const num = Number(fCell.rawV);
          if (Number.isFinite(num)) cachedResult = num;
        }
      }
      const newXml = buildCellXml({
        col: fol.colNum,
        row: fol.rowNum,
        styleAttr: fCell.styleAttr,
        value: { formula: translated, ...(cachedResult !== undefined ? { result: cachedResult } : {}) },
        sst,
        nsPrefix,
      });
      fCells.set(fol.colNum, {
        ...fCell,
        formulaType: '',
        sharedIndex: undefined,
        formulaText: translated,
        rawXml: newXml,
      });
      dirtyRows.add(fol.rowNum);
    }
    sharedFormulaMasters.delete(si);
    sharedFormulaFollowers.delete(si);
  }

  function ensureWritableRow(rowNum, baseOpenTagSourceRec = null) {
    let rowRec = rowsByNum.get(rowNum);
    if (!rowRec) {
      let openTag = `<${nsPrefix}row r="${rowNum}">`;
      if (baseOpenTagSourceRec) {
        openTag = baseOpenTagSourceRec.openTag;
        if (isSelfClosingTag(openTag)) {
          openTag = openTag.replace(/\s*\/\s*>$/, '>');
        }
        openTag = setXmlAttr(openTag, 'r', rowNum);
        openTag = setXmlAttr(openTag, 'spans', null);
      }
      rowRec = {
        rowNum,
        openTag,
        rawXml: '',
        innerXml: '',
        selfClosing: false,
        parsedCells: new Map(),
      };
      rowsByNum.set(rowNum, rowRec);
    } else {
      ensureRowParsed(rowRec, nsPrefix);
      if (isSelfClosingTag(rowRec.openTag)) {
        rowRec.openTag = rowRec.openTag.replace(/\s*\/\s*>$/, '>');
        rowRec.selfClosing = false;
      }
      // 移除可能过期的 spans 提示，防止 Excel 截断新增列
      rowRec.openTag = setXmlAttr(rowRec.openTag, 'spans', null);
    }
    if (rowNum > maxExistingRow) maxExistingRow = rowNum;
    dirtyRows.add(rowNum);
    return rowRec;
  }

  // 1) 应用已有/指定坐标单元格修改 (cellUpdates)
  for (const upd of plan.cellUpdates || []) {
    const { row, col, value } = upd;
    if (!Number.isInteger(row) || row < 1 || !Number.isInteger(col) || col < 1) continue;
    guardSharedFormulaMasterOverwrite(row, col);
    const rowRec = ensureWritableRow(row, null);
    const styleAttr = inferCellStyle(rowRec, col);
    const cellXml = buildCellXml({ col, row, styleAttr, value, sst, nsPrefix });
    if (cellXml) {
      rowRec.parsedCells.set(col, { ref: `${colIndexToLetter(col)}${row}`, col, row, styleAttr, rawXml: cellXml });
    } else {
      rowRec.parsedCells.delete(col);
    }
    if (col > maxExistingCol) maxExistingCol = col;
  }

  // 追加和复制只能落在空行。即使上层表头识别有误，也不能覆盖已有单元格。
  for (const { row } of [...(plan.appendRows || []), ...(plan.cloneRows || [])]) {
    const existing = rowsByNum.get(row);
    if (existing && /<(?:[\w.-]+:)?(?:v|f|is)\b/.test(existing.rawXml)) {
      throw new Error(`第 ${row} 行已存在内容，已取消新增，请重新查表。`);
    }
  }

  // 2) 应用末尾新增行 (appendRows)：自动继承模板行高与各列边框/样式
  for (const app of plan.appendRows || []) {
    const rowNum = app.row;
    const rowRec = ensureWritableRow(rowNum, templateRowRec);
    const maxCols = Math.max(app.totalCols || 0, ...Array.from(templateRowCells.keys()), 0);
    // 先铺设模板行的空白样式骨架（确保整行边框/底色连续不断裂）
    for (let c = 1; c <= maxCols; c++) {
      const st = templateRowCells.get(c)?.styleAttr ?? colDefaultStyles.get(c);
      if (st !== undefined) {
        const emptyStyled = buildCellXml({ col: c, row: rowNum, styleAttr: st, value: null, sst, nsPrefix });
        if (emptyStyled) {
          rowRec.parsedCells.set(c, { ref: `${colIndexToLetter(c)}${rowNum}`, col: c, row: rowNum, styleAttr: st, rawXml: emptyStyled });
        }
      }
    }
    for (const f of app.fields || []) {
      const st = inferCellStyle(rowRec, f.col);
      const cellXml = buildCellXml({ col: f.col, row: rowNum, styleAttr: st, value: f.value, sst, nsPrefix });
      if (cellXml) {
        rowRec.parsedCells.set(f.col, { ref: `${colIndexToLetter(f.col)}${rowNum}`, col: f.col, row: rowNum, styleAttr: st, rawXml: cellXml });
      } else {
        rowRec.parsedCells.delete(f.col);
      }
      if (f.col > maxExistingCol) maxExistingCol = f.col;
    }
  }

  // 3) 应用模板复制行 (cloneRows)：无损克隆整行单元格值、样式与相对平移公式，再叠加 overrides
  for (const cl of plan.cloneRows || []) {
    const srcRec = rowsByNum.get(cl.templateRow);
    const srcCells = srcRec ? ensureRowParsed(srcRec, nsPrefix) : templateRowCells;
    const rowNum = cl.row;
    const rowRec = ensureWritableRow(rowNum, srcRec || templateRowRec);
    const deltaRow = rowNum - cl.templateRow;

    for (const [colNum, srcCell] of srcCells.entries()) {
      const targetRef = `${colIndexToLetter(colNum)}${rowNum}`;
      let clonedXml = '';

      if (srcCell.hasFormula) {
        let baseFormula = srcCell.formulaText || '';
        if (srcCell.formulaType === 'shared' && !baseFormula && srcCell.sharedIndex !== undefined) {
          const master = sharedFormulaMasters.get(srcCell.sharedIndex);
          if (master) {
            baseFormula = translateFormulaReferences(
              master.formulaText,
              cl.templateRow - master.masterRow,
              colNum - master.masterCol,
            );
          }
        }
        const shiftedFormula = translateFormulaReferences(baseFormula, deltaRow, 0);
        clonedXml = buildCellXml({
          col: colNum,
          row: rowNum,
          styleAttr: srcCell.styleAttr,
          value: { formula: shiftedFormula },
          sst,
          nsPrefix,
        });
      } else {
        // 直接原样复用源单元格内部结构（如共享字符串索引、富文本、数值、样式），仅替换 r="X99" 坐标属性
        const cOpenEnd = findTagClose(srcCell.rawXml, 0);
        const oldOpen = srcCell.rawXml.slice(0, cOpenEnd + 1);
        const newOpen = setXmlAttr(oldOpen, 'r', targetRef);
        clonedXml = newOpen + srcCell.rawXml.slice(cOpenEnd + 1);
      }

      rowRec.parsedCells.set(colNum, {
        ref: targetRef,
        col: colNum,
        row: rowNum,
        styleAttr: srcCell.styleAttr,
        rawXml: clonedXml,
      });
      if (colNum > maxExistingCol) maxExistingCol = colNum;
    }

    for (const ov of cl.overrides || []) {
      const st = inferCellStyle(rowRec, ov.col);
      const cellXml = buildCellXml({ col: ov.col, row: rowNum, styleAttr: st, value: ov.value, sst, nsPrefix });
      if (cellXml) {
        rowRec.parsedCells.set(ov.col, { ref: `${colIndexToLetter(ov.col)}${rowNum}`, col: ov.col, row: rowNum, styleAttr: st, rawXml: cellXml });
      } else {
        rowRec.parsedCells.delete(ov.col);
      }
      if (ov.col > maxExistingCol) maxExistingCol = ov.col;
    }
  }

  // 4) 可选行高微调（仅在 Univer 显式调整行高时使用）
  for (const rh of plan.rowHeights || []) {
    const rowRec = ensureWritableRow(rh.row, null);
    if (typeof rh.heightPt === 'number' && rh.heightPt > 0) {
      rowRec.openTag = setXmlAttr(rowRec.openTag, 'ht', String(rh.heightPt));
      rowRec.openTag = setXmlAttr(rowRec.openTag, 'customHeight', '1');
    }
    if (typeof rh.hidden === 'boolean') {
      rowRec.openTag = setXmlAttr(rowRec.openTag, 'hidden', rh.hidden ? '1' : null);
    }
  }

  if (dirtyRows.size === 0) {
    return sheetXml;
  }

  // 按行号严格升序拼装 <sheetData>（未脏行 100% 原文直出，脏行内部按列升序拼装）
  const sortedRowNums = Array.from(rowsByNum.keys()).sort((a, b) => a - b);
  const rowXmlChunks = [];
  const closeRowTag = `</${nsPrefix}row>`;

  for (const rNum of sortedRowNums) {
    const rowRec = rowsByNum.get(rNum);
    if (!dirtyRows.has(rNum)) {
      rowXmlChunks.push(rowRec.rawXml);
      continue;
    }
    const sortedCols = Array.from(rowRec.parsedCells.keys()).sort((a, b) => a - b);
    if (sortedCols.length === 0) {
      // 若行本身仍有自定义行高/隐藏属性，保留空 <row .../>，否则跳过纯空行
      const hasRowProps = /\s(ht|hidden|s|outlineLevel)\s*=/.test(rowRec.openTag);
      if (hasRowProps) {
        const selfClosed = rowRec.openTag.replace(/>$/, '/>');
        rowXmlChunks.push(selfClosed);
      }
      continue;
    }
    const cellsJoined = sortedCols.map((c) => rowRec.parsedCells.get(c).rawXml).join('');
    rowXmlChunks.push(rowRec.openTag + cellsJoined + closeRowTag);
  }

  const newSheetDataXml = `<${nsPrefix}sheetData>${rowXmlChunks.join('')}</${nsPrefix}sheetData>`;
  let nextSheetXml = sheetXml.slice(0, sdNode.start) + newSheetDataXml + sheetXml.slice(sdNode.end);

  // 5) 若存在 <dimension ref="A1:J10"/> 且新边界超出原范围，平滑扩展右下角边界
  const dimNodes = scanElementsByLocalName(nextSheetXml, 'dimension', 0, sdNode.start);
  if (dimNodes.length > 0) {
    const dNode = dimNodes[0];
    const oldRef = getXmlAttr(dNode.openTag, 'ref') || '';
    const parts = oldRef.split(':');
    const startParsed = parseCellRef(parts[0] || 'A1') || { col: 1, row: 1 };
    const endParsed = parseCellRef(parts[1] || parts[0] || 'A1') || startParsed;
    const finalMaxCol = Math.max(endParsed.col, maxExistingCol);
    const finalMaxRow = Math.max(endParsed.row, maxExistingRow);
    if (finalMaxCol > endParsed.col || finalMaxRow > endParsed.row) {
      const newDimRef = `${formatCellRef(startParsed.col, startParsed.row)}:${formatCellRef(finalMaxCol, finalMaxRow)}`;
      const newDimTag = setXmlAttr(dNode.openTag, 'ref', newDimRef);
      nextSheetXml = nextSheetXml.slice(0, dNode.start) + newDimTag + nextSheetXml.slice(dNode.end);
    }
  }

  return nextSheetXml;
}

// ─── 8. 对外公开的高阶无损补丁入口 ──────────────────────────────────────────

/**
 * 对磁盘上的 `.xlsx` / `.xlsm` 执行多表或单表无损局部补丁，并写入 `outputPath`。
 *
 * @param {string} sourcePath 源 `.xlsx` / `.xlsm` 路径
 * @param {string} outputPath 输出临时文件路径
 * @param {Array<{
 *   sheetName: string,
 *   cellUpdates?: Array<{ row: number, col: number, value: any }>,
 *   appendRows?: Array<{ row: number, totalCols?: number, fields: Array<{ col: number, value: any }> }>,
 *   cloneRows?: Array<{ row: number, templateRow: number, totalCols?: number, overrides: Array<{ col: number, value: any }> }>,
 *   rowHeights?: Array<{ row: number, heightPt: number | null, hidden?: boolean }>,
 *   styleTemplateRow?: number,
 * }>} sheetPlans
 */
function applyLosslessOoxmlPatch(sourcePath, outputPath, sheetPlans) {
  const srcBuf = fs.readFileSync(sourcePath);
  const archive = LosslessZipArchive.fromBuffer(srcBuf);
  const workbookSheets = resolveWorkbookSheets(archive);
  const sst = new SharedStringsTable(archive.readText('xl/sharedStrings.xml'));

  let anySheetChanged = false;

  for (const plan of sheetPlans || []) {
    const targetNameLower = String(plan.sheetName || '').trim().toLowerCase();
    const sheetMeta = workbookSheets.find((s) => s.name.toLowerCase() === targetNameLower);
    if (!sheetMeta) {
      throw new Error(`无损写回未找到工作表「${plan.sheetName}」（可用：${workbookSheets.map((s) => s.name).join('、')}）`);
    }
    const origXml = archive.readText(sheetMeta.partPath);
    if (!origXml) {
      throw new Error(`工作表部件缺失：${sheetMeta.partPath}`);
    }
    const patchedXml = patchWorksheetXml(origXml, sst, plan);
    if (patchedXml !== origXml) {
      archive.writeText(sheetMeta.partPath, patchedXml);
      anySheetChanged = true;
    }
  }

  if (anySheetChanged) {
    if (sst.dirty && sst.exists) {
      archive.writeText('xl/sharedStrings.xml', sst.toXml());
      ensureSharedStringsRegistered(archive);
    }
    invalidateCalcChainAndEnableFullCalc(archive);
  }

  const outBuf = archive.toBuffer();
  fs.writeFileSync(outputPath, outBuf);
  return { changed: anySheetChanged, byteLength: outBuf.length };
}

/**
 * 供自动化测试或审计检查目标工作簿的 ZIP 部件指纹清单（sha256 / crc32 / 部件集合）。
 */
function inspectOoxmlParts(filePath) {
  const archive = LosslessZipArchive.fromBuffer(fs.readFileSync(filePath));
  return {
    parts: archive.listNames(),
    entries: archive.entries.map((e) => ({
      name: e.name,
      crc: e.crc,
      compressedSize: e.compressedData.length,
      uncompressedSize: e.uncompressedSize,
      method: e.method,
    })),
    readText: (part) => archive.readText(part),
    readBuffer: (part) => archive.readBuffer(part),
  };
}

module.exports = {
  LosslessZipArchive,
  SharedStringsTable,
  colIndexToLetter,
  colLetterToIndex,
  parseCellRef,
  translateFormulaReferences,
  applyLosslessOoxmlPatch,
  inspectOoxmlParts,
};
