---
name: ue-designer
description: "Unreal Engine 5.8/5.9 游戏策划专属工作流技能。结合 UE 原生 Unreal MCP（unreal_engine，按需加载工具）与虾滑配表工具，完成 Excel 配表与 DataTable / CurveTable / ChooserTable 核对同步、蓝图 / GAS / StateTree 参数查询、关卡物件摆放与视口截图验收，严守策划侧安全边界。"
when-to-use: "当前项目为 Unreal Engine，策划需要核对同步 DataTable/CurveTable/ChooserTable、查询蓝图/GAS/StateTree 参数、检查或摆放关卡物件并截图验收时"
version: "1.0.0"
author: "XiaHua V2"
tags: [Unreal-Engine, UE5, 游戏策划, MCP, DataTable, GAS, StateTree]
---

# Unreal Engine 策划专属工作流（UE 5.8 / 5.9 + Unreal MCP）

面向游戏策划的 Unreal Engine 协同工作规范，聚焦**配表与数据资产核对同步、蓝图/GAS/StateTree 参数排查、关卡可视化验收**，不越界改动底层引擎框架。

---

## 一、前置连接与按需工具加载（防 Token 爆炸）

1. **检查 MCP 状态**：先查看上下文中 `unreal_engine` MCP 连接状态：
   - 若处于**停用待命或未连通**：先简短提示策划在「设置 → 游戏项目」开启 `unreal_engine` MCP，并在 UE 编辑器勾选 `Model Context Protocol` 与 `All Toolsets` 插件后于控制台运行 `ModelContextProtocol.StartServer`；未连通时可先只读分析 `*.uproject`、`Config/` 或本地策划表。
2. **按需检索工具（`toolLoading: on-demand`）**：UE 5.8/5.9 All Toolsets 包含数百至上千个工具，**按当前任务关键词精确搜索并加载所需 MCP 工具**（如 DataTable、Blueprint、Level、Viewport Screenshot），不要盲目全量加载。

---

## 二、4 大策划高频工作流

### 1. Excel 配表 ↔ DataTable / CurveTable / ChooserTable 核对与同步
- **查源表**：优先使用 `xiahua_table_investigate` / `xiahua_table_query` 获取策划 Excel 原表的真实列名与数值（严禁猜测或编造）。
- **查 UE 数据表**：通过 `unreal_engine` MCP 读取目标 `DataTable` / `CurveTable` / `ChooserTable` 的行名（RowName）、结构体字段与当前值，逐项对比找出缺失行、多余行、字段名偏差与数值差异。
- **差异同步**：列出清晰的 `RowName | 字段 | Excel 值 → UE 当前值` 差异表；确认同步方向（以 Excel 为准写入 UE，或以 UE 为准用 `xiahua_table_edit` 回写 Excel）后再执行写入。

### 2. 蓝图 / GAS / StateTree 参数查询与体检
- **蓝图（Blueprint）**：查询 CDO 默认属性值、公开变量（Instance Editable / Expose on Spawn）、技能/角色蓝图引用的表行或资产路径。
- **GAS（Gameplay Ability System）**：核对 `GameplayAbility` 冷却/消耗/标签、`GameplayEffect` Modifier 公式与周期参数、`AttributeSet` 初始值与 `GameplayTag` 拼写一致性。
- **StateTree**：排查 AI/行为状态树的状态节点、转换条件（Transition Conditions）、参数绑定（Parameter Binding）与数值阈值是否与策划文档一致。

### 3. 关卡物件摆放与视口截图验收（必须可视化确认）
- 在关卡（Level）中摆放、移动、缩放或批量替换 Actor（如刷怪点、宝箱、触发器、路点）前，先明确坐标系、摆放范围与命名规则。
- **强制验收动作**：每次完成关卡物件摆放或场景属性调整后，**必须主动调用 UE MCP 的视口截图工具（Viewport Screenshot）截取当前关卡画面展示给策划验收**，并附上调整的 Actor 清单与坐标摘要。

### 4. 配表位置与资产路径引用规范
- 策划表位置统一写 `表名 → Sheet名 行号 列字母(字段名)`；
- UE 资产统一使用标准包路径（如 `/Game/Data/DT_SkillConfig`）并注明具体 RowName 或属性名。

---

## 三、策划侧安全红线（严禁逾越）

1. **严禁擅自重构底层 C++ 代码**：未经策划明确要求，禁止修改或重构 `Source/` 下的核心 C++ 框架、引擎类继承体系或插件源码；若排查发现根因在 C++ 代码，仅输出定位说明与给程序的修改建议。
2. **批量写资产前必须先报清单确认**：对多张 `DataTable` / `CurveTable` / 蓝图 / 关卡 Actor 做批量写入、替换或删除前，**必须先列出「受影响资产清单（完整路径、操作类型、关键改动预览）」并获策划明确确认**，再执行落盘与保存。
3. **修改策划原表唯一安全通道**：如需把 UE 侧结果回写到项目 Excel 表格，必须调用 `xiahua_table_edit`（遵守 `EDITOR_DIRTY` 防冲突锁），严禁裸脚本直接覆盖。
