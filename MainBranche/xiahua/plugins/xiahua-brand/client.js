/* global document */
/**
 * 虾滑 V2 极简品牌插件 — DeepSeek Harness 原生客户端模块（./client）。
 *
 * 零上游修改接管 DeepSeek Harness 品牌槽位：
 * - 左上角（sidebar.brand.mark / sidebar.brand.name）：显示「同框叠构 XH」极简矢量标 +「虾滑」标题（自适应浅/深色）
 * - 浏览器页签 favicon：同步替换为曜石黑「同框叠构 XH」矢量图标
 * - 欢迎页中央（conversation.hero.brand.mark）：保持隐藏，维持纯净输入工作区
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

    const FAVICON_DATA_URI =
      'data:image/svg+xml,'
      + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
        + '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">'
        + '<stop offset="0%" stop-color="#1F222A"/><stop offset="100%" stop-color="#0D0E12"/>'
        + '</linearGradient></defs>'
        + '<rect x="1" y="1" width="62" height="62" rx="15" fill="url(#g)" stroke="#FFFFFF" stroke-opacity="0.13" stroke-width="1.25"/>'
        + '<rect x="16.5" y="17.5" width="5.2" height="29" rx="1.2" fill="#687082"/>'
        + '<rect x="42.3" y="17.5" width="5.2" height="29" rx="1.2" fill="#687082"/>'
        + '<polygon points="16.5,17.5 22.8,17.5 47.5,46.5 41.2,46.5" fill="none" stroke="#15171D" stroke-width="1.6" stroke-linejoin="round"/>'
        + '<polygon points="41.2,17.5 47.5,17.5 22.8,46.5 16.5,46.5" fill="none" stroke="#15171D" stroke-width="1.6" stroke-linejoin="round"/>'
        + '<polygon points="16.5,17.5 22.8,17.5 47.5,46.5 41.2,46.5" fill="#FFFFFF"/>'
        + '<polygon points="41.2,17.5 47.5,17.5 22.8,46.5 16.5,46.5" fill="#FFFFFF"/>'
        + '</svg>',
      )

    function SidebarBrandMark(props) {
      const size = Math.max(16, Math.min(24, Number(props?.size) || 20))
      return h(
        'span',
        { className: 'xh-brand-mark', 'aria-hidden': 'true' },
        h(
          'svg',
          {
            width: size,
            height: size,
            viewBox: '0 0 64 64',
            fill: 'none',
            className: 'xh-brand-mark-svg',
          },
          h(
            'defs',
            null,
            h(
              'linearGradient',
              { id: 'xh-mark-bg', x1: '0', y1: '0', x2: '0', y2: '1' },
              h('stop', { offset: '0%', stopColor: '#1F222A' }),
              h('stop', { offset: '100%', stopColor: '#0D0E12' }),
            ),
          ),
          h('rect', {
            x: '1',
            y: '1',
            width: '62',
            height: '62',
            rx: '15',
            fill: 'url(#xh-mark-bg)',
            stroke: '#FFFFFF',
            strokeOpacity: '0.14',
            strokeWidth: '1.5',
          }),
          h('rect', { x: '16.5', y: '17.5', width: '5.2', height: '29', rx: '1.2', fill: '#687082' }),
          h('rect', { x: '42.3', y: '17.5', width: '5.2', height: '29', rx: '1.2', fill: '#687082' }),
          h('polygon', {
            points: '16.5,17.5 22.8,17.5 47.5,46.5 41.2,46.5',
            fill: 'none',
            stroke: '#15171D',
            strokeWidth: '1.6',
            strokeLinejoin: 'round',
          }),
          h('polygon', {
            points: '41.2,17.5 47.5,17.5 22.8,46.5 16.5,46.5',
            fill: 'none',
            stroke: '#15171D',
            strokeWidth: '1.6',
            strokeLinejoin: 'round',
          }),
          h('polygon', { points: '16.5,17.5 22.8,17.5 47.5,46.5 41.2,46.5', fill: '#FFFFFF' }),
          h('polygon', { points: '41.2,17.5 47.5,17.5 22.8,46.5 16.5,46.5', fill: '#FFFFFF' }),
        ),
      )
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

        let link = document.querySelector('link[rel~="icon"]')
        const created = !link
        const prevHref = link ? link.getAttribute('href') : null
        if (!link) {
          link = document.createElement('link')
          link.setAttribute('rel', 'icon')
          document.head.appendChild(link)
        }
        link.setAttribute('type', 'image/svg+xml')
        link.setAttribute('href', FAVICON_DATA_URI)

        return () => {
          document.title = prevTitle
          if (created && link && link.parentNode) {
            link.parentNode.removeChild(link)
          } else if (link && prevHref !== null) {
            link.setAttribute('href', prevHref)
          }
        }
      }, 'xiahua-brand: document title & favicon')

      ctx.effect(() => ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register(
        { name: 'sidebar.brand.mark' },
        SidebarBrandMark,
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
.xh-hero-hidden {
  display: none !important;
}
.xh-brand-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
  flex-shrink: 0;
}
.xh-brand-mark-svg {
  display: block;
}
.xh-brand-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  letter-spacing: 0.4px;
  line-height: 1;
}
/* 彻底隐藏新会话欢迎页中央的整行 Logo 与默认标语 (.headline)，只保留干净的输入工作区 */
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
