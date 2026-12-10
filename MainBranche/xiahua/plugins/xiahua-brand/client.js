/* global document */
/**
 * 虾滑 V2 极简品牌插件 — DeepSeek Harness 原生客户端模块（./client）。
 *
 * 零上游修改清理 DeepSeek Harness 原有品牌与 Logo：
 * - 左上角（sidebar.brand.mark / sidebar.brand.name）：不显示任何图标，仅保留「虾滑」二字
 * - 欢迎页中央（conversation.hero.brand.mark）：彻底隐藏居中 Logo 与默认标语，保持纯净输入区
 */
window.__ModuleLoader__.load({
  id: 'xiahua-brand',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement

    const inject = ['slots']

    function HiddenSidebarMark() {
      return h('span', { className: 'xh-brand-mark-hidden', 'aria-hidden': 'true' })
    }

    function SidebarBrandName() {
      return h('span', { className: 'xh-brand-title' }, '虾滑')
    }

    function HiddenHeroMark() {
      return h('span', { className: 'xh-hero-hidden', 'aria-hidden': 'true' })
    }

    function apply(ctx) {
      ctx.effect(() => {
        if (typeof document === 'undefined') return undefined
        const prevTitle = document.title
        document.title = '虾滑'
        return () => { document.title = prevTitle }
      }, 'xiahua-brand: document title')

      ctx.effect(() => ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register(
        { name: 'sidebar.brand.mark' },
        HiddenSidebarMark,
      )), 'xiahua-brand: sidebar mark')

      ctx.effect(() => ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register(
        { name: 'sidebar.brand.name' },
        SidebarBrandName,
      )), 'xiahua-brand: sidebar name')

      ctx.effect(() => ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register(
        { name: 'conversation.hero.brand.mark' },
        HiddenHeroMark,
      )), 'xiahua-brand: hero mark')
    }

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
  meta: () => ({
    stylesheets: {
      'xiahua-brand.css': {
        text: () => `
.xh-brand-mark-hidden,
.xh-hero-hidden {
  display: none !important;
}
/* 隐藏左上角紧邻「虾滑」文字之前的图标占位容器 (.brandMark)，不留多余空隙 */
span:has(+ span .xh-brand-title) {
  display: none !important;
}
.xh-brand-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  letter-spacing: 0.4px;
  line-height: 1;
}
/* 彻底隐藏新会话欢迎页中央的整行 Logo 与默认标语 (.headline)，只保留干净的输入工作区（不嵌套 :has） */
div:has(> span .xh-hero-hidden),
span:has(.xh-hero-hidden),
span:has(.xh-hero-hidden) + span {
  display: none !important;
}
`,
      },
    },
  }),
})
