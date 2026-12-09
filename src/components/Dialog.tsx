import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "./useDismiss";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  /** 底部操作区（如取消 / 确认）。 */
  footer?: ReactNode;
}

/** 对话框：需要用户决策时使用（design-spec §6.3）。危险操作须展示影响范围。 */
export default function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useRef("dlg-title").current;
  const descId = useRef("dlg-desc").current;
  useDismiss(open, onClose, panelRef);

  // A2：焦点陷阱 —— 打开时聚焦面板并把 Tab 循环限制在面板内，关闭后归还焦点到触发元素。
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const prev = document.activeElement as HTMLElement | null;
    const selector =
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const focusFirst = () => {
      const items = panel?.querySelectorAll<HTMLElement>(selector);
      (items && items.length ? items[0] : panel)?.focus();
    };
    focusFirst();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(selector)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (items.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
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
    <div className="sj-overlay sj-overlay--center">
      <div
        className="sj-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="sj-dialog__head">
          <h2 className="sj-dialog__title" id={titleId}>
            {title}
          </h2>
          {description && (
            <p className="sj-dialog__desc" id={descId}>
              {description}
            </p>
          )}
        </div>
        {children && <div className="sj-dialog__body">{children}</div>}
        {footer && <div className="sj-dialog__footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
