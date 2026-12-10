/**
 * 虾滑 V2 通用策划流程图 — 5 类标准策划节点组件（基于 @xyflow/react）。
 * 类型：terminal（开始/结束）、action（行为/动作）、state（状态/阶段）、condition（条件分支）、group（分组/注释）。
 */
import React from 'react'
import { Handle, Position } from '@xyflow/react'

const TYPE_TAG = {
  terminal: '开始 / 结束',
  action: '行为 / 动作',
  state: '状态 / 阶段',
  condition: '条件分支',
  group: '分组 / 注释',
}

function NodeHandles({ direction }) {
  const isLR = direction === 'LR'
  return (
    <>
      <Handle type="target" position={isLR ? Position.Left : Position.Top} className="xhf-handle" />
      <Handle type="source" position={isLR ? Position.Right : Position.Bottom} className="xhf-handle" />
    </>
  )
}

function BaseFlowNode({ type, data, selected }) {
  const dir = data?.direction || 'TB'
  const label = data?.label || '未命名节点'
  const description = data?.description || ''
  const cls = `xhf-node xhf-node-${type}${selected ? ' is-selected' : ''}`

  if (type === 'terminal') {
    return (
      <div className={cls}>
        <NodeHandles direction={dir} />
        <div className="xhf-node-title">{label}</div>
        {description ? <div className="xhf-node-desc">{description}</div> : null}
      </div>
    )
  }

  return (
    <div className={cls}>
      <NodeHandles direction={dir} />
      <div className="xhf-node-header">
        <span className="xhf-node-dot" />
        <span className="xhf-node-badge">{TYPE_TAG[type] || type}</span>
      </div>
      <div className="xhf-node-title">{label}</div>
      {description ? <div className="xhf-node-desc">{description}</div> : null}
    </div>
  )
}

export const flowNodeTypes = {
  terminal: (props) => <BaseFlowNode {...props} type="terminal" />,
  action: (props) => <BaseFlowNode {...props} type="action" />,
  state: (props) => <BaseFlowNode {...props} type="state" />,
  condition: (props) => <BaseFlowNode {...props} type="condition" />,
  group: (props) => <BaseFlowNode {...props} type="group" />,
}
