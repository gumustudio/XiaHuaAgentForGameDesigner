/**
 * 虾滑 V2 长期记忆与自动化任务体验裁剪 — DeepSeek Harness 客户端模块（./client）。
 *
 * 零上游修改精准裁剪「自动化任务」空状态推荐模板卡片（[data-testid="schedule-recommendations"]）：
 * - 保留第 1 项「每日简报」与第 2 项「每周回顾」两张通用工作场景卡片；
 * - 隐藏第 3～8 项与游戏策划无关的卡片（Issue 扫描、插件兼容检查、主题和论文追踪、分支和 worktree 清理、天气和出行、一周运动计划）。
 */
window.__ModuleLoader__.load({
  id: 'xiahua-memory',
  factory: () => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const inject = []

    function apply() {
      // 样式由 meta.stylesheets 托管，随模块生命周期自动挂载与清理
    }

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
  meta: () => ({
    stylesheets: {
      'xiahua-schedule-recommendations-trim.css': {
        text: () => `
/* 自动化任务空状态推荐卡片裁剪：仅保留前 2 项（每日简报、每周回顾），隐藏第 3~8 项 */
[data-testid="schedule-recommendations"] ul > li:nth-child(n + 3) {
  display: none !important;
}
`,
      },
    },
  }),
})
