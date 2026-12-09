import { useMemo } from "react";
import { iconMarkup } from "./icons";

/**
 * 统一图标组件。复用交付包 `src/assets/icons`（Lucide 风格，stroke=currentColor）：
 * 构建期内联 SVG，颜色随 CSS currentColor 变化，正确适配浅色/深色主题。
 *
 * 规范：图标按钮必须提供可访问名称（传 `label`）；装饰性图标自动 `aria-hidden`。
 * 默认 20px（导航/常规），工具栏 18px。
 */
export interface IconProps {
  /** 图标文件名（不含扩展名），如 `pen-line`。 */
  name: string;
  /** 像素尺寸，默认 20。 */
  size?: number;
  className?: string;
  /** 可访问名称；提供则作为 role=img 暴露，否则视为装饰并隐藏。 */
  label?: string;
}

export default function Icon({ name, size = 20, className, label }: IconProps) {
  const html = useMemo(() => iconMarkup(name), [name]);

  if (!html) {
    // 不伪造：缺图标时渲染占位方块，便于开发期发现拼写错误。
    return (
      <span
        className={className}
        style={{
          width: size,
          height: size,
          display: "inline-block",
          background: "var(--sj-surface-2)",
          borderRadius: 4,
        }}
        role="img"
        aria-label={label ?? `缺失图标 ${name}`}
      />
    );
  }

  return (
    <span
      className={className}
      style={{ width: size, height: size, display: "inline-flex", flex: "0 0 auto" }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
