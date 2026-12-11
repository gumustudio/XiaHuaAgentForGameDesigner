---
name: cocos-designer
description: "Cocos Creator 3.8+ 游戏策划专属工作流技能。结合 Cocos MCP（cocos_creator，按需加载工具）完成 3.8+ 场景节点树查询、UI Prefab 属性批量调整与 Excel 配表导出 JSON 数据校验，严守策划侧安全边界。"
when-to-use: "当前项目为 Cocos Creator 3.8+，策划需要查询场景节点树、批量调整 UI Prefab 属性、或校验策划配表导出的 JSON 数据时"
version: "1.0.0"
author: "XiaHua V2"
tags: [Cocos-Creator, 游戏策划, MCP, Prefab, UI, JSON校验]
---

# Cocos Creator 3.8+ 策划专属工作流（Cocos + funplay-cocos-mcp）

面向游戏策划的 Cocos Creator 3.8+ 协同工作规范，聚焦**场景节点树巡检、UI Prefab 属性批量调整与配表导出 JSON 数据校验**，确保策划改配高效且不破坏工程引用。

---

## 一、前置连接与按需工具加载

1. **检查 MCP 状态**：先查看上下文中 `cocos_creator` MCP 连接状态：
   - 若未启用或未连通，简短提示策划在 Cocos Creator 3.8+ 安装并启动 `funplay-cocos-mcp` 扩展（默认 `http://127.0.0.1:8765/mcp`），再前往「设置 → 游戏项目」点击「一键启用」并检测连接；
   - 未连接时仍可基于 `projectFolder` 只读核查 `assets/` 目录下的 JSON 数据、`.scene` / `.prefab` 结构与 `package.json`。
2. **按需加载工具（`toolLoading: on-demand`）**：按当前目标搜索加载对应的 Cocos MCP 工具（节点树查询、组件属性读写、Prefab 编辑），避免一次性加载全部工具。

---

## 二、4 大策划高频工作流

### 1. 3.8+ 场景节点树与组件巡检
- 通过 `cocos_creator` MCP 查询当前打开场景或指定 `.scene` 的完整节点树层级、Active 开关、Layer 分组与挂载组件属性；
- 快速定位遮挡层级异常、失活节点、空组件脚本（`MissingScript`）或错误绑定的资源 UUID。

### 2. UI Prefab 属性批量核对与调整
- 针对高频 UI 组件做一致性巡检与批量调优：`UITransform`（尺寸/锚点）、`Widget`（屏幕适配边距）、`Label` / `RichText`（字号/行高/颜色/多语言 Key）、`Sprite`（九宫格/图片引用）、`Button`（过渡模式与交互区）；
- 批量调整多个 UI Prefab 前，先汇总每个 Prefab 受影响节点路径与改前/改后值，确保不误伤嵌套 Prefab 覆写（PrefabInstance overrides）。

### 3. Excel 配表 ↔ 导出 JSON 数据一致性校验
- 使用 `xiahua_table_investigate` / `xiahua_table_query` 读取策划原表，与 `assets/resources/`（或项目指定数据目录）下导出的 `.json` 配表逐项比对：
  - 检查主键 ID 漏导/多导、字段名大小写与类型偏差（数字被导出成字符串、数组/分隔符解析错位、空值处理不一致）；
  - 校验外键引用（如道具 ID、技能 ID、多语言文本 Key）在目标 JSON 表中是否真实存在。

### 4. 引用规范
- 策划表位置统一写 `表名 → Sheet名 行号 列字母(字段名)`；
- Cocos 资产统一注明 `assets/...` 路径、节点路径与组件属性名（如 `assets/prefabs/ui/ShopPanel.prefab → Root/Header/TitleLabel (cc.Label.fontSize)`）。

---

## 三、策划侧安全红线（严禁逾越）

1. **严禁擅自重构底层核心 TypeScript 框架代码**：未经策划明确要求，禁止改动底层框架基类、UI 管理器、资源加载器、网络层或构建插件代码；排查发现框架级问题时只输出定位与给程序的修改建议。
2. **批量写入资产前必须先列清单确认**：批量修改 `.scene`、`.prefab` 或覆盖导出 JSON 数据文件前，**必须先列出受影响资产清单（路径、节点/键名、修改前后预览）并获策划确认**后再执行。
3. **严禁破坏 `.meta` 与 UUID**：绝不手工篡改或删除 `.meta` 文件，禁止通过直接移动/覆盖绕过 Cocos 资源 UUID 映射。
4. **修改策划原表唯一安全通道**：回写 Excel/CSV 策划表必须调用 `xiahua_table_edit`（遵守 `EDITOR_DIRTY` 防冲突锁）。
