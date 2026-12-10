/**
 * 零外部依赖的高清 SVG -> PNG 导出器（适配浅色 / 深色主题，完整保留中文、连线与条件标注）。
 */
import { NODE_TYPE_META } from '../schema.ts'

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function wrapText(text, maxChars) {
  const raw = String(text || '').trim()
  if (!raw) return []
  const out = []
  for (const seg of raw.split(/\r?\n/)) {
    let i = 0
    while (i < seg.length) {
      out.push(seg.slice(i, i + maxChars))
      i += maxChars
    }
  }
  return out.slice(0, 4)
}

function getThemePalette(isDark) {
  if (isDark) {
    return {
      bg: '#151517',
      edge: '#7b8494',
      edgeLabelBg: '#232326',
      edgeLabelText: '#cfd3d6',
      textPrimary: '#f5f6f7',
      textSecondary: '#aeb4be',
      nodes: {
        terminal: { fill: '#172b24', stroke: '#34d399', badge: '#34d399' },
        action: { fill: '#192436', stroke: '#60a5fa', badge: '#60a5fa' },
        state: { fill: '#241e38', stroke: '#a78bfa', badge: '#a78bfa' },
        condition: { fill: '#2e2416', stroke: '#fbbf24', badge: '#fbbf24' },
        group: { fill: '#202226', stroke: '#6b7280', badge: '#9ca3af', dashed: true },
      },
    }
  }
  return {
    bg: '#ffffff',
    edge: '#8c95a6',
    edgeLabelBg: '#f5f6f7',
    edgeLabelText: '#4b5563',
    textPrimary: '#111827',
    textSecondary: '#6b7280',
    nodes: {
      terminal: { fill: '#ecfdf5', stroke: '#10b981', badge: '#059669' },
      action: { fill: '#eff6ff', stroke: '#3b82f6', badge: '#2563eb' },
      state: { fill: '#f5f3ff', stroke: '#8b5cf6', badge: '#7c3aed' },
      condition: { fill: '#fffbeb', stroke: '#f59e0b', badge: '#d97706' },
      group: { fill: '#f9fafb', stroke: '#9ca3af', badge: '#6b7280', dashed: true },
    },
  }
}

export function buildFlowchartSvg(doc, isDark = false) {
  const palette = getThemePalette(isDark)
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
  const edges = Array.isArray(doc?.edges) ? doc.edges : []
  const isLR = doc?.direction === 'LR'

  if (nodes.length === 0) return ''

  const boxes = new Map()
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const n of nodes) {
    const base = NODE_TYPE_META[n.type] || NODE_TYPE_META.action
    const descLines = wrapText(n.description, 18)
    const w = Math.max(base.width, Math.min(280, String(n.label || '').length * 14 + 44))
    const h = Math.max(base.height, 44 + (descLines.length > 0 ? descLines.length * 16 + 10 : 0))
    const x = Number(n.position?.x || 0)
    const y = Number(n.position?.y || 0)
    boxes.set(n.id, { node: n, x, y, w, h, descLines })
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x + w > maxX) maxX = x + w
    if (y + h > maxY) maxY = y + h
  }

  const pad = 48
  const width = Math.max(320, Math.round(maxX - minX + pad * 2))
  const height = Math.max(240, Math.round(maxY - minY + pad * 2))
  const ox = pad - minX
  const oy = pad - minY

  const edgeSvg = []
  for (const e of edges) {
    const s = boxes.get(e.source)
    const t = boxes.get(e.target)
    if (!s || !t) continue
    const x1 = isLR ? s.x + ox + s.w : s.x + ox + s.w / 2
    const y1 = isLR ? s.y + oy + s.h / 2 : s.y + oy + s.h
    const x2 = isLR ? t.x + ox : t.x + ox + t.w / 2
    const y2 = isLR ? t.y + oy + t.h / 2 : t.y + oy
    const cx1 = isLR ? x1 + (x2 - x1) * 0.5 : x1
    const cy1 = isLR ? y1 : y1 + (y2 - y1) * 0.5
    const cx2 = isLR ? x2 - (x2 - x1) * 0.5 : x2
    const cy2 = isLR ? y2 : y2 - (y2 - y1) * 0.5

    edgeSvg.push(
      `<path d="M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}" fill="none" stroke="${palette.edge}" stroke-width="1.6" marker-end="url(#xhf-arrow)" />`,
    )
    if (e.label) {
      const mx = (x1 + x2) / 2
      const my = (y1 + y2) / 2
      const tw = Math.max(36, e.label.length * 11 + 14)
      edgeSvg.push(
        `<rect x="${mx - tw / 2}" y="${my - 11}" width="${tw}" height="22" rx="6" fill="${palette.edgeLabelBg}" stroke="${palette.edge}" stroke-width="0.6" />`,
        `<text x="${mx}" y="${my + 4}" text-anchor="middle" font-size="11" fill="${palette.edgeLabelText}" font-family="Microsoft YaHei, PingFang SC, sans-serif">${escapeXml(e.label)}</text>`,
      )
    }
  }

  const nodeSvg = []
  for (const { node, x, y, w, h, descLines } of boxes.values()) {
    const theme = palette.nodes[node.type] || palette.nodes.action
    const rx = node.type === 'terminal' ? Math.round(h / 2) : 12
    const dash = theme.dashed ? ' stroke-dasharray="6 4"' : ''
    const nx = x + ox
    const ny = y + oy
    nodeSvg.push(
      `<rect x="${nx}" y="${ny}" width="${w}" height="${h}" rx="${rx}" fill="${theme.fill}" stroke="${theme.stroke}" stroke-width="1.5"${dash} />`,
    )
    const titleY = descLines.length > 0 ? ny + 28 : ny + h / 2 + 5
    nodeSvg.push(
      `<text x="${nx + w / 2}" y="${titleY}" text-anchor="middle" font-size="13" font-weight="600" fill="${palette.textPrimary}" font-family="Microsoft YaHei, PingFang SC, sans-serif">${escapeXml(node.label)}</text>`,
    )
    descLines.forEach((line, idx) => {
      nodeSvg.push(
        `<text x="${nx + w / 2}" y="${titleY + 18 + idx * 15}" text-anchor="middle" font-size="11" fill="${palette.textSecondary}" font-family="Microsoft YaHei, PingFang SC, sans-serif">${escapeXml(line)}</text>`,
      )
    })
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <marker id="xhf-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="${palette.edge}" />
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="${palette.bg}" />
  ${edgeSvg.join('\n  ')}
  ${nodeSvg.join('\n  ')}
</svg>`
}

export async function exportFlowchartPng(doc, isDark = false) {
  const svgStr = buildFlowchartSvg(doc, isDark)
  if (!svgStr) throw new Error('当前画布没有可导出的节点')

  const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('生成图片失败'))
      el.src = url
    })

    const scale = 2
    const canvas = document.createElement('canvas')
    canvas.width = img.width * scale
    canvas.height = img.height * scale
    const ctx2d = canvas.getContext('2d')
    ctx2d.scale(scale, scale)
    ctx2d.drawImage(img, 0, 0)

    const pngUrl = canvas.toDataURL('image/png')
    const a = document.createElement('a')
    const safeName = String(doc?.title || 'flowchart').replace(/[<>:"/\\|?*]/g, '_')
    a.href = pngUrl
    a.download = `${safeName}.png`
    document.body.appendChild(a)
    a.click()
    a.remove()
    return true
  } finally {
    URL.revokeObjectURL(url)
  }
}
