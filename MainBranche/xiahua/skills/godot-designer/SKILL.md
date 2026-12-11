---
name: godot-designer
description: "Godot 4 游戏策划专属工作流技能。结合 Godot MCP（godot_engine，按需加载工具）与 Godot 纯文本 .tscn 场景 / .tres Resource 资产特性，完成 Excel 配表数据转 .tres 资源、节点 @export 参数巡检与调试运行，严守策划侧安全边界。"
when-to-use: "当前项目为 Godot 4，策划需要将配表转成 .tres Resource、巡检 .tscn 场景节点 @export 参数、检查资源引用或运行场景调试验证时"
version: "1.0.0"
author: "XiaHua V2"
tags: [Godot4, 游戏策划, MCP, tscn, tres, Resource]
---

# Godot 4 策划专属工作流（Godot 4 + godot-mcp）

面向游戏策划的 Godot 4 协同工作规范，充分发挥 Godot **纯文本 `.tscn` 场景与 `.tres` Resource 资产可读性优势**，配合 `godot_engine` MCP 完成配表同步、参数巡检与调试验证。

---

## 一、前置连接与环境检查

1. **检查 MCP 状态**：先查看上下文中 `godot_engine` MCP 状态：
   - 若未启用或未连通，提示策划在「插件 → 连接器 → `godot_engine`」中填入本机 Godot 4 可执行文件 `GODOT_PATH`，再前往「设置 → 游戏项目」点击「一键启用」并检测连接；
   - 即使 MCP 暂未启动，因 `.tscn` / `.tres` / `project.godot` 均为纯文本格式，仍可先只读检视场景树结构与 Resource 字段。
2. **按需加载工具（`toolLoading: on-demand`）**：仅按需搜索加载当前操作对应的 Godot MCP 工具（如场景读写、节点属性检查、运行与日志抓取）。

---

## 二、4 大策划高频工作流

### 1. Excel / CSV 配表数据 ↔ `.tres` Resource 资产转换与校验
- 使用 `xiahua_table_investigate` / `xiahua_table_query` 读取策划表数据，并与项目中已有自定义 `Resource`（`class_name` 对应的 `.tres` 文件）结构做字段对齐。
- 生成或更新 `.tres` 时，**先读取 1 份现成同类型 `.tres` 样本**，严格沿用其 `gd_resource` 头、`script_class`、`ext_resource` 路径（`res://...`）与类型格式（`Vector2`、`Color`、`Array[...]`、`Dictionary` 等），严禁臆造字段名或破坏资源头结构。

### 2. 场景树与节点 `@export` 参数巡检
- 检视目标 `.tscn` 场景中的节点层级、挂载脚本、信号连接（`[connection]`）及覆写的 `@export` 数值参数；
- 对比多个关卡/敌人/UI 场景中同名 `@export` 参数的覆盖值，快速发现漏配、越界数值、错误碰撞层（`collision_layer` / `collision_mask`）或无效 `res://` 路径引用。

### 3. 运行调试与报错回溯
- 通过 `godot_engine` MCP 启动指定主场景或测试场景并采集运行时调试输出/报错日志；
- 遇到节点路径失效（`Node not found`）、资源加载空值或 `@export` 类型不匹配时，直接定位到具体 `.tscn` 节点路径与 `.tres` 字段并给出最小修正方案。

### 4. 引用规范
- 配表引用写 `表名 → Sheet名 行号 列字母(字段名)`；
- Godot 资产统一使用标准 `res://` 路径并注明具体节点路径或 `@export` 属性名（如 `res://scenes/enemy/slime.tscn → Slime(CharacterBody2D).max_hp`）。

---

## 三、策划侧安全红线（严禁逾越）

1. **严禁擅自重构底层核心框架代码**：未经策划明确要求，禁止重写或重构核心 Autoload 单例、底层 GDScript / C# 系统架构或自定义插件源码；发现底层脚本缺陷时先向策划汇报定位与给程序的修改建议。
2. **批量写入 `.tscn` / `.tres` 前必须先列清单确认**：在批量生成、覆盖或修改多个 `.tres` 资源或 `.tscn` 场景文件前，**必须先列出受影响资产清单（`res://` 路径、改动字段、前后值对比）并经策划明确确认**后再落盘。
3. **保护资源引用 ID**：修改纯文本 `.tscn` / `.tres` 时不得破坏 `[ext_resource]` / `[sub_resource]` 的 `id` / `uid` 对应关系；优先复用 Godot MCP 工具或严格按原结构最小增量更新。
4. **修改策划原表唯一安全通道**：回写 Excel/CSV 策划表必须使用 `xiahua_table_edit`（遵守 `EDITOR_DIRTY` 防冲突锁）。
