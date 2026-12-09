import { useRef, useState, type ReactNode } from "react";
import { useDismiss } from "./useDismiss";
import Icon from "./Icon";

export interface PopoverProps {
  /** 触发器可见内容（如「更多」图标）。 */
  trigger: ReactNode;
  /** 触发器可访问名称。 */
  label: string;
  align?: "start" | "end";
  children: ReactNode;
}

/** 桌面短菜单：低频功能收纳于此，不在主工具栏平铺（design-spec §1.3 渐进披露）。 */
export default function Popover({ trigger, label, align = "end", children }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), wrapRef);

  return (
    <div className="sj-pop" ref={wrapRef}>
      <button
        type="button"
        className="sj-pop__trigger"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
      >
        {trigger}
      </button>
      {open && (
        <div
          className={`sj-pop__panel sj-pop__panel--${align}`}
          role="menu"
          onClick={(e) => {
            // F14：选中任一菜单项后自动关闭（item 自身 onClick 先执行，再冒泡到这里）。
            if ((e.target as HTMLElement).closest('[role="menuitem"]')) setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** 菜单项，配合 Popover 使用。 */
export function PopoverItem({
  icon,
  children,
  onClick,
  tone,
}: {
  icon?: string;
  children: ReactNode;
  onClick?: () => void;
  tone?: "default" | "danger";
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`sj-pop__item${tone === "danger" ? " sj-pop__item--danger" : ""}`}
      onClick={onClick}
    >
      {icon && <Icon name={icon} size={18} />}
      {children}
    </button>
  );
}
