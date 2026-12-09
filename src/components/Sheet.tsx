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

  useEffect(() => {
    if (open) panelRef.current?.focus();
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
