import type { ButtonHTMLAttributes } from "react";

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** 分类色点（hex）。省略则无点。 */
  dot?: string;
  active?: boolean;
}

/** 分类 / 筛选标签：低饱和、短文本（design-spec §6.4）。可交互时作为按钮。 */
export default function Chip({ dot, active = false, className, children, ...rest }: ChipProps) {
  return (
    <button
      type="button"
      className={`sj-chip${active ? " active" : ""}${className ? ` ${className}` : ""}`}
      aria-pressed={active}
      {...rest}
    >
      {dot && <span className="sj-chip__dot" style={{ background: dot }} aria-hidden />}
      <span>{children}</span>
    </button>
  );
}
