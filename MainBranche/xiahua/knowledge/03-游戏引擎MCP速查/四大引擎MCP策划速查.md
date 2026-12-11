# 四大游戏引擎 MCP 策划速查

虾滑 V2 已出厂预置 Unreal Engine、Unity、Godot 4 与 Cocos Creator 四套标准 MCP 连接器模板，均默认配置为 **`toolLoading: "on-demand"`（按需加载工具）**，避免海量引擎工具 Schema 一次性占满上下文。

## 引擎接入速览

| 游戏引擎 | 预置连接器名 | 默认传输 / 地址 | 配套内置技能 |
| --- | --- | --- | --- |
| Unreal Engine 5.8 / 5.9 | `unreal_engine` | Streamable HTTP `http://127.0.0.1:8000/mcp` | `/ue-designer` |
| Unity | `unity_engine` | Streamable HTTP `http://127.0.0.1:8080/mcp` | `/unity-designer` |
| Cocos Creator 3.8+ | `cocos_creator` | Streamable HTTP `http://127.0.0.1:8765/mcp` | `/cocos-designer` |
| Godot 4 | `godot_engine` | stdio (`@coding-solo/godot-mcp`) | `/godot-designer` |

## Unreal Engine 5.8 / 5.9 开启步骤

1. 在 UE 编辑器打开「编辑 → 插件」，启用 `Model Context Protocol` 与 `All Toolsets` 并重启编辑器。
2. 在底部控制台执行启动命令：
   ```text
   ModelContextProtocol.StartServer
   ```
3. 在虾滑「设置 → 游戏项目」或左侧「插件 → 连接器」一键启用 `unreal_engine` 并检测连通性。
4. 策划高频场景：核对 Excel 与 `DataTable` / `CurveTable` / `ChooserTable` 差异、批量检查关卡 Actor 参数、读取蓝图公开可配置变量。

## Unity / Godot 4 / Cocos Creator 要点

- **Unity**：在编辑器安装并启动 MCP for Unity HTTP 服务（默认 `8080`），常用于核对 `ScriptableObject` 配置资产与 Prefab 挂载参数。
- **Godot 4**：在「插件 → 连接器」为 `godot_engine` 填入本机 Godot 4 可执行路径（`GODOT_PATH`），并可结合 `.tscn / .tres` 纯文本资产特性高效比对数值。
- **Cocos Creator 3.8+**：在编辑器启用 `funplay-cocos-mcp`（默认 `8765`），适合核对 UI Prefab 节点树、组件属性与界面交互状态。

## 引擎协作安全边界

- 修改引擎资产前，**先读取目标资产当前结构与字段名并向策划确认变更清单**，避免批量误改场景或覆盖未提交的资产文件。
- 涉及版本控制（Git / Perforce / SVN）的二进制资产（如 `.uasset` / `.prefab`），修改前确认已签出或可安全回退。
