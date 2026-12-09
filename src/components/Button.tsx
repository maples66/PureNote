import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  block?: boolean;
}

/** 通用按钮。语义遵循 design-spec §6.1：一个容器内最多一个 primary。 */
export default function Button({
  variant = "secondary",
  loading = false,
  block = false,
  className,
  children,
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`sj-btn sj-btn--${variant}${block ? " sj-btn--block" : ""}${className ? ` ${className}` : ""}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <span className="sj-btn__spinner" aria-hidden />}
      {children}
    </button>
  );
}
