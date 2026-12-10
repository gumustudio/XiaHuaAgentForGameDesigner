/**
 * 虾滑 V2 通用流程图数据模型（.flow.json）、dagre 自动排版与 Mermaid 导出。
 * 被 Node 宿主（index.ts / tool.ts）与前端画布（client-entry.jsx）共同复用。
 */
import dagre from '@dagrejs/dagre'

export type FlowNodeType = 'terminal' | 'action' | 'state' | 'condition' | 'group'
export type FlowDirection = 'TB' | 'LR'

export interface FlowNode {
  id: string
  type: FlowNodeType
  label: string
  description?: string
  position: { x: number; y: number }
}

export interface FlowEdge {
  id: string
  source: string
  target: string
  label?: string
}

export interface FlowDocument {
  version: 1
  title: string
  direction: FlowDirection
  updatedAt: string
  nodes: FlowNode[]
  edges: FlowEdge[]
}

export const NODE_TYPE_META: Record<FlowNodeType, { label: string; width: number; height: number }> = {
  terminal: { label: '开始/结束', width: 172, height: 54 },
  action: { label: '行为/动作', width: 212, height: 74 },
  state: { label: '状态/阶段', width: 224, height: 86 },
  condition: { label: '条件分支', width: 204, height: 78 },
  group: { label: '分组/注释', width: 224, height: 82 },
}

const VALID_TYPES = new Set<string>(Object.keys(NODE_TYPE_META))

export function normalizeNodeType(raw: unknown): FlowNodeType {
  const s = String(raw || '').trim().toLowerCase()
  if (VALID_TYPES.has(s)) return s as FlowNodeType
  if (s === 'start' || s === 'end' || s === 'start_end') return 'terminal'
  if (s === 'phase' || s === 'stage') return 'state'
  if (s === 'decision' || s === 'branch' || s === 'if') return 'condition'
  if (s === 'note' || s === 'comment' || s === 'memo') return 'group'
  return 'action'
}

export function normalizeDirection(raw: unknown): FlowDirection {
  const s = String(raw || '').trim().toUpperCase()
  return s === 'LR' ? 'LR' : 'TB'
}

function estimateNodeSize(node: Pick<FlowNode, 'type' | 'label' | 'description'>): { width: number; height: number } {
  const base = NODE_TYPE_META[node.type] || NODE_TYPE_META.action
  const labelLen = String(node.label || '').length
  const descLen = String(node.description || '').length
  const extraWidth = Math.min(80, Math.max(0, labelLen - 10) * 6)
  const extraHeight = descLen > 0 ? Math.min(54, 18 + Math.ceil(descLen / 18) * 14) : 0
  return {
    width: base.width + extraWidth,
    height: base.height + extraHeight,
  }
}

/**
 * 使用 @dagrejs/dagre 计算无重叠节点坐标（支持 TB 竖排 / LR 横排）。
 */
export function computeDagreLayout(
  nodes: FlowNode[],
  edges: FlowEdge[],
  direction: FlowDirection = 'TB',
): FlowNode[] {
  if (!Array.isArray(nodes) || nodes.length === 0) return []
  const dir = normalizeDirection(direction)
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({
    rankdir: dir,
    nodesep: dir === 'TB' ? 58 : 48,
    ranksep: dir === 'TB' ? 76 : 96,
    marginx: 40,
    marginy: 40,
  })

  const sizes = new Map<string, { width: number; height: number }>()
  for (const node of nodes) {
    const sz = estimateNodeSize(node)
    sizes.set(node.id, sz)
    g.setNode(node.id, { width: sz.width, height: sz.height })
  }

  const nodeIds = new Set(nodes.map((n) => n.id))
  for (const edge of edges) {
    if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
      g.setEdge(edge.source, edge.target)
    }
  }

  dagre.layout(g)

  return nodes.map((node) => {
    const pos = g.node(node.id)
    const sz = sizes.get(node.id) || { width: 200, height: 72 }
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
      return { ...node, position: node.position || { x: 40, y: 40 } }
    }
    return {
      ...node,
      position: {
        x: Math.round(pos.x - sz.width / 2),
        y: Math.round(pos.y - sz.height / 2),
      },
    }
  })
}

export function normalizeFlowDocument(raw: any, opts: { fallbackTitle?: string; autoLayout?: boolean } = {}): FlowDocument {
  const title = String(raw?.title || opts.fallbackTitle || '未命名流程图').trim().slice(0, 80) || '未命名流程图'
  const direction = normalizeDirection(raw?.direction)
  const rawNodes = Array.isArray(raw?.nodes) ? raw.nodes : []
  const rawEdges = Array.isArray(raw?.edges) ? raw.edges : []

  const seenNodeIds = new Set<string>()
  let needsAutoLayout = opts.autoLayout === true
  const nodes: FlowNode[] = []

  rawNodes.forEach((n: any, idx: number) => {
    if (!n || typeof n !== 'object') return
    let id = String(n.id || `n${idx + 1}`).trim()
    if (!id) id = `n${idx + 1}`
    while (seenNodeIds.has(id)) id = `${id}_${idx + 1}`
    seenNodeIds.add(id)

    const hasPos =
      n.position &&
      typeof n.position.x === 'number' &&
      Number.isFinite(n.position.x) &&
      typeof n.position.y === 'number' &&
      Number.isFinite(n.position.y)

    if (!hasPos) needsAutoLayout = true

    const desc = typeof n.description === 'string' ? n.description.trim() : ''
    nodes.push({
      id,
      type: normalizeNodeType(n.type),
      label: String(n.label || id).trim().slice(0, 120) || id,
      ...(desc ? { description: desc.slice(0, 400) } : {}),
      position: hasPos ? { x: Math.round(n.position.x), y: Math.round(n.position.y) } : { x: 40, y: 40 },
    })
  })

  const seenEdgeIds = new Set<string>()
  const edges: FlowEdge[] = []
  rawEdges.forEach((e: any, idx: number) => {
    if (!e || typeof e !== 'object') return
    const source = String(e.source || '').trim()
    const target = String(e.target || '').trim()
    if (!source || !target || !seenNodeIds.has(source) || !seenNodeIds.has(target)) return
    let id = String(e.id || `e_${source}_${target}_${idx + 1}`).trim()
    while (seenEdgeIds.has(id)) id = `${id}_${idx + 1}`
    seenEdgeIds.add(id)
    const label = typeof e.label === 'string' ? e.label.trim().slice(0, 80) : ''
    edges.push({
      id,
      source,
      target,
      ...(label ? { label } : {}),
    })
  })

  const finalNodes = needsAutoLayout && opts.autoLayout !== false
    ? computeDagreLayout(nodes, edges, direction)
    : nodes

  return {
    version: 1,
    title,
    direction,
    updatedAt: new Date().toISOString(),
    nodes: finalNodes,
    edges,
  }
}

export function createStarterFlowDocument(title = '新玩法流程图'): FlowDocument {
  const nodes: FlowNode[] = [
    { id: 'start', type: 'terminal', label: '流程开始', description: '触发入口条件', position: { x: 0, y: 0 } },
    { id: 'state_1', type: 'state', label: '核心阶段', description: '补充该阶段的玩法或系统规则', position: { x: 0, y: 0 } },
    { id: 'check_1', type: 'condition', label: '是否达成目标？', position: { x: 0, y: 0 } },
    { id: 'end', type: 'terminal', label: '流程结束', position: { x: 0, y: 0 } },
  ]
  const edges: FlowEdge[] = [
    { id: 'e1', source: 'start', target: 'state_1', label: '进入' },
    { id: 'e2', source: 'state_1', target: 'check_1' },
    { id: 'e3', source: 'check_1', target: 'end', label: '是' },
    { id: 'e4', source: 'check_1', target: 'state_1', label: '否 / 重试' },
  ]
  return {
    version: 1,
    title,
    direction: 'TB',
    updatedAt: new Date().toISOString(),
    nodes: computeDagreLayout(nodes, edges, 'TB'),
    edges,
  }
}

/**
 * 导出标准 Mermaid flowchart 语法代码。
 */
export function exportToMermaid(doc: FlowDocument): string {
  const dir = normalizeDirection(doc?.direction)
  const lines: string[] = [`flowchart ${dir}`]
  const safeId = (raw: string, idx: number) => {
    const cleaned = String(raw || '').replace(/[^A-Za-z0-9_]/g, '_')
    return /^[A-Za-z]/.test(cleaned) ? cleaned : `N_${cleaned || idx + 1}`
  }
  const escapeLabel = (text: string) =>
    String(text || '').replace(/"/g, "'").replace(/\r?\n/g, '<br/>')

  const idMap = new Map<string, string>()
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes : []
  const edges = Array.isArray(doc?.edges) ? doc.edges : []

  nodes.forEach((n, idx) => {
    const mid = safeId(n.id, idx)
    idMap.set(n.id, mid)
    const fullText = n.description ? `${n.label}\n${n.description}` : n.label
    const lbl = escapeLabel(fullText)
    if (n.type === 'terminal') lines.push(`  ${mid}(["${lbl}"])`)
    else if (n.type === 'state') lines.push(`  ${mid}[["${lbl}"]]`)
    else if (n.type === 'condition') lines.push(`  ${mid}{"${lbl}"}`)
    else if (n.type === 'group') lines.push(`  ${mid}[/"${lbl}"/]`)
    else lines.push(`  ${mid}["${lbl}"]`)
  })

  for (const e of edges) {
    const src = idMap.get(e.source)
    const tgt = idMap.get(e.target)
    if (!src || !tgt) continue
    if (e.label) {
      lines.push(`  ${src} -->|"${escapeLabel(e.label)}"| ${tgt}`)
    } else {
      lines.push(`  ${src} --> ${tgt}`)
    }
  }

  return lines.join('\n')
}
