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

  useEffect(() => {
    if (open) panelRef.current?.focus();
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
