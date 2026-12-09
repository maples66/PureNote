import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "./useDismiss";
import IconButton from "./IconButton";

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
}

/** 底部抽屉：移动端选择 / 插入 / 日历详情优先使用（design-spec §6.3）。 */
export default function Sheet({ open, onClose, title, children }: SheetProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useRef(`sheet-${Math.random().toString(36).slice(2)}`).current;
  useDismiss(open, onClose, panelRef);

  // A2：焦点陷阱（与 Dialog 一致）。
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const prev = document.activeElement as HTMLElement | null;
    const selector =
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const items = () =>
      Array.from(panel?.querySelectorAll<HTMLElement>(selector) ?? []).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
    (items()[0] ?? panel)?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !panel) return;
      const list = items();
      if (list.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey && (active === first || active === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      } else if (!active || !panel.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      prev?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="sj-overlay">
      <div
        className="sj-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        ref={panelRef}
      >
        {title && (
          <div className="sj-sheet__head">
            <h2 className="sj-sheet__title" id={titleId}>
              {title}
            </h2>
            <IconButton icon="chevron-left" label="关闭" onClick={onClose} />
          </div>
        )}
        <div className="sj-sheet__body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
