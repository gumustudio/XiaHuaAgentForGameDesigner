# XiaHuaAgentForGameDesigner（虾滑 V2）

面向**游戏策划**的 AI Agent 工作台 V2 重构项目，基于 **DeepSeek Harness (`dsh` / Cordis 微内核)** 构建，采用**小步渐进迁移、插件化挂载、零上游魔改**的演进方式。

## 仓库结构

- [Doc/V2重构规划与阶段成果文档.md](Doc/V2重构规划与阶段成果文档.md)：重构路线图、阶段成果验收与资产迁移清单
- `MainBranche/`：V2 代码主干
  - `deepseek-harness/`：上游 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)（以 Git Submodule 方式锁定版本）
  - `xiahua/cordis.patch.yml`：虾滑 V2 覆盖配置（模型路由与插件挂载）
  - `xiahua/plugins/xiahua-bootstrap/`：M0 最小验证插件（注册 `xiahua_status` 自检工具）
  - `start-web.bat` / `start-web.ps1`：一键启动本地 Web 对话界面

## 快速开始（M0 基线）

```powershell
# 1. 拉取仓库及上游子模块
git clone --recurse-submodules https://github.com/gumustudio/XiaHuaAgentForGameDesigner.git
cd XiaHuaAgentForGameDesigner\MainBranche

# 2. 安装依赖并构建 deepseek-harness 运行时产物
cd deepseek-harness
npx.cmd -y pnpm@11.28.5 install
$env:DSH_EXPERIMENTAL_TYPESCRIPT_COMPILER = "1"
.\node_modules\.bin\pnpm.cmd run build:artifacts
cd ..

# 3. 复制环境变量模板并填入密钥
copy .env.example .env
# 编辑 .env 填入 ZAI_CODING_CN_API_KEY

# 4. 启动本地 Web 对话界面
.\start-web.bat
```

## 迭代与回退约定

- 每个小步迁移完成后，先在本地做一次粒度清晰的 Conventional Commit（如 `feat(m1): ...`），确保每一步都可随时安全 `git reset` / `git revert` 回退。
- 真实 API Key 与 `.dsh-home/` 运行态已通过 `.gitignore` 严格隔离，严禁提交到仓库。
