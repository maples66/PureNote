import { useEffect, type RefObject } from "react";

/**
 * 浮层通用关闭逻辑：Esc 关闭、点击外部关闭、打开时锁背景滚动。
 * 供 Sheet / Dialog / Popover 复用（design-spec §6.3：Esc/返回键关闭）。
 */
export function useDismiss(
  open: boolean,
  onClose: () => void,
  ref: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!open) return;

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    }
    function onDown(e: MouseEvent | TouchEvent) {
      const el = ref.current;
      if (el && !el.contains(e.target as Node)) onClose();
    }

    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose, ref]);
}
