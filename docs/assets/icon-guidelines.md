# 素笺 SVG 图标规范

## 风格与网格

- 风格：**远山意境 · 极简线条**（对齐 `docs/assets/icon-gallery.png` 图标设计集）。
- `viewBox="0 0 24 24"`；默认 `fill="none"`、`stroke="currentColor"`、`stroke-width="1.8"`。
- `stroke-linecap="round"`、`stroke-linejoin="round"`；主体居中，视觉边界约 2–22。
- 少量实心结构（圆点、引号、锁孔、视频播放三角）用 `fill="currentColor"`；不得写死十六进制色值或位图。
- 图标自带的透明度仅表达图形层次：`copy` 后层方框、`map-pin` 底部水纹、`wifi-off` 外弧、`loader` 渐隐圆点、`redo` 的停用态示例。

## 清单

- 共 **87** 枚，位于 `src/assets/icons/<kebab-case>.svg`，由 `icons.ts` 构建期内联。
- **83** 枚按参考设计图逐枚描摹；D、E 两组标题写 (10)，但参考图各只绘 8 枚，
  缺 `bold`、`highlight`、`play`、`headphones` 四枚，已按同一线条语言补齐。
- 参考图 D 行标成「高亮」的 S+横线图形语义为删除线，落在 `strikethrough.svg`。
- 新增 9 枚：`eye`、`eye-off`、`panel-left`、`capsule`、`minus`、`square`、`copy`、`info`、`triangle-alert`。

## 使用

- 常规/导航 20–22px；编辑工具栏 18px；窗口控制 13px；空状态 40–48px。
- 颜色随 CSS `currentColor` 变化，自动适配浅色/深色主题；不要给图标写死颜色。
- 不要把 Emoji 用作正式 UI 图标。
- 图标按钮必须提供 `aria-label`；桌面端应提供 `title`/tooltip；装饰性图标由 `Icon` 自动 `aria-hidden`。
- 更新图标后运行 `npm run test -- --pool=threads src/components/Icon.test.tsx` 校验 87 枚清单与 SVG 契约。
