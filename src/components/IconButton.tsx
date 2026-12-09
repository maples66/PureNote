import { forwardRef, type ButtonHTMLAttributes } from "react";
import Icon from "./Icon";

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** 图标名（assets/icons）。 */
  icon: string;
  /** 可访问名称，必填（design-spec §6.5）。同时作为 tooltip。 */
  label: string;
  size?: number;
  active?: boolean;
}

/** 图标按钮：必须有可访问名称；桌面端以 title 作 tooltip。 */
const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, size = 20, active = false, className, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`sj-iconbtn${active ? " active" : ""}${className ? ` ${className}` : ""}`}
      aria-label={label}
      title={label}
      {...rest}
    >
      <Icon name={icon} size={size} />
    </button>
  );
});

export default IconButton;
