import { useEffect, useRef, useState, type ReactNode } from "react";
import { computeWindow } from "./grouping";

export interface VirtualListProps<T> {
  items: T[];
  itemHeight: number;
  renderItem: (item: T, index: number) => ReactNode;
  overscan?: number;
  className?: string;
  onEndReached?: () => void;
}

/** 定高虚拟列表：仅渲染视口 ±overscan 行，上下用占位撑高，滚动容器自身。 */
export default function VirtualList<T>({
  items,
  itemHeight,
  renderItem,
  overscan = 6,
  className,
  onEndReached,
}: VirtualListProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [vh, setVh] = useState(480);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setVh(el.clientHeight || 480);
    measure();
    const onScroll = () => {
      setScrollTop(el.scrollTop);
      if (onEndReached && el.scrollTop + el.clientHeight >= el.scrollHeight - itemHeight * 2) {
        onEndReached();
      }
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro?.disconnect();
    };
  }, [itemHeight, onEndReached]);

  const { start, end, padTop, padBottom } = computeWindow(
    scrollTop,
    vh,
    itemHeight,
    items.length,
    overscan,
  );
  const slice = items.slice(start, end);

  return (
    <div
      ref={ref}
      className={className}
      style={{ overflowY: "auto", height: "100%", minHeight: 0 }}
    >
      <div style={{ height: padTop }} />
      {slice.map((it, i) => (
        <div key={start + i} style={{ height: itemHeight }}>
          {renderItem(it, start + i)}
        </div>
      ))}
      <div style={{ height: padBottom }} />
    </div>
  );
}
