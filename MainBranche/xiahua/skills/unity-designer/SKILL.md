---
name: unity-designer
description: "Unity 游戏策划专属工作流技能。结合 Unity MCP（unity_engine，按需加载工具）与项目资产结构，完成 ScriptableObject / Prefab 数值属性核对与批量调整、Excel 配表与组件字段映射校验以及 Missing Reference 资产引用体检，严守策划侧安全边界。"
when-to-use: "当前项目为 Unity，策划需要核对或批量调整 ScriptableObject / Prefab 数值、排查配表与组件字段映射、或扫描场景/预制体 Missing Reference 时"
version: "1.0.0"
author: "XiaHua V2"
tags: [Unity, 游戏策划, MCP, ScriptableObject, Prefab, 资产体检]
---

# Unity 策划专属工作流（Unity + MCP for Unity）

面向游戏策划的 Unity 协同工作规范，聚焦 **ScriptableObject / Prefab 数值配置、配表字段映射核对与 Missing Reference 资产体检**，严守策划工具定位不越界修改程序框架。

---

## 一、前置连接与按需工具加载

1. **检查 MCP 状态**：先查看上下文中 `unity_engine` MCP 连接状态：
   - 若未启用或未连通，简短提示策划在「设置 → 游戏项目」启用 `unity_engine` 并在 Unity 编辑器启动 MCP for Unity HTTP 服务（默认 `http://127.0.0.1:8080/mcp`）；
   - 当 Unity MCP 未开启但项目已绑定 `projectFolder` 时，仍可只读分析 `Assets/` 下的 YAML 序列化文本资产（`.asset` / `.prefab` / `.unity`）与 `.meta` GUID 映射。
2. **按需加载工具（`toolLoading: on-demand`）**：仅按任务检索加载所需的 Unity MCP 工具（如资产查询、Inspector 属性读写、场景层级检查），避免冗余工具占满上下文。

---

## 二、4 大策划高频工作流

### 1. ScriptableObject（SO）数值核对与批量调整
- 结合 `xiahua_table_investigate` / `xiahua_table_query` 读取策划表基准值，与目标 `ScriptableObject`（`.asset`）序列化字段逐项比对。
- 批量调优多份 SO（如武器配置、关卡波次、角色属性配置）时，先输出「资产路径 | 字段名 | 原值 → 新值」差异对照表，确认后再经 Unity MCP 写入并标记 `SetDirty` / 保存资产。

### 2. Prefab 与场景组件参数巡检
- 通过 `unity_engine` MCP 查询 Prefab 层级、挂载组件（Collider、AudioSource、Animator、业务 MonoBehaviour 参数）的 Inspector 数值。
- 检查同一类 Prefab（如怪物、UI 弹窗、道具掉落物）的公共配置规范（Layer、Tag、缩放比例、碰撞体参数、Canvas/RectTransform 锚点）是否统一。

### 3. 配表与组件字段映射核查
- 核对策划 Excel 表的列名、枚举值、资源键与 Unity 脚本 `[SerializeField]` 字段名或配置反序列化结构是否一一对应；
- 快速定位因字段改名、大小写不一致、类型不匹配（int/float/string/enum）导致的读表默认值回退或解析失败。

### 4. Missing Reference（丢失引用）与断链排查
- 扫描指定目录或场景中的 `Missing (Mono Script)`、`Missing Prefab` 以及 Inspector 中指向空对象/已删除贴图/音效/Sprite 的 `Missing Reference`；
- 按「资产路径 → 节点路径 → 组件与字段名 → 缺失原因」输出可操作修复清单，协助策划补齐引用或联系美术/程序恢复资源。

---

## 三、策划侧安全红线（严禁逾越）

1. **严禁擅自重构底层 C# 核心框架代码**：未经策划明确要求，禁止修改 `Assets/Scripts/` 或 `Packages/` 下的底层 C# 核心框架、热更管线、渲染管线或通用系统代码；若排查发现属于程序代码 Bug，仅提供定位路径与修复建议。
2. **批量修改引擎资产前必须先列清单确认**：批量写入或修改 `.asset`（ScriptableObject）、`.prefab`、`.unity` 场景资产前，**必须先列出完整的受影响资产清单（路径、修改字段、改前→改后预览）并获策划确认**后再执行。
3. **保护 `.meta` 与 GUID 完整性**：严禁随意删除、重命名或手工篡改 `.meta` 文件中的 GUID，防止引发全项目大面积引用丢失。
4. **修改策划原表唯一安全通道**：回写 Excel/CSV 策划表必须使用 `xiahua_table_edit`（严禁裸脚本直写覆盖）。
