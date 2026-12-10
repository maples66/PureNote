import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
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

/**
 * 桌面短菜单。面板用 position:fixed + 运行时坐标，脱离祖先 overflow:hidden 的裁切，
 * 并在下方空间不足时自动向上翻转、左右夹在视口内。仍在原 DOM 子树内，点击外部关闭照常生效。
 */
export default function Popover({ trigger, label, align = "end", children }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({
    position: "fixed",
    top: -9999,
    left: -9999,
    right: "auto",
    bottom: "auto",
  });
  useDismiss(open, () => setOpen(false), wrapRef);

  const place = () => {
    const t = triggerRef.current?.getBoundingClientRect();
    if (!t) return;
    const p = panelRef.current?.getBoundingClientRect();
    const pw = p?.width ?? 200;
    const ph = p?.height ?? 240;
    const gap = 6;
    const margin = 8;
    const below = t.bottom + gap;
    const flipUp = below + ph > window.innerHeight - margin && t.top - gap - ph > margin;
    const top = flipUp ? t.top - gap - ph : below;
    let left = align === "end" ? t.right - pw : t.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - pw - margin));
    setStyle({ position: "fixed", top, left, right: "auto", bottom: "auto" });
  };

  useLayoutEffect(() => {
    if (!open) return;
    place();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => place();
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <div className="sj-pop" ref={wrapRef}>
      <button
        ref={triggerRef}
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
          ref={panelRef}
          className={`sj-pop__panel sj-pop__panel--${align}`}
          style={style}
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
