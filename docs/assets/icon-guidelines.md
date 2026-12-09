# 素笺 SVG 图标规范

- 风格：Lucide 风格单色线性图标。
- viewBox：24×24；默认 stroke-width 1.8；fill none；stroke currentColor。
- linecap/linejoin：round。
- 常规尺寸 20px；编辑工具栏 18px；导航 20px；空状态 48px。
- 不要把 Emoji 用作正式 UI 图标。
- SVG 仅负责图形，不内置颜色；颜色由 CSS token 控制。
- 图标按钮必须提供 aria-label；桌面端应提供 tooltip。
