import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";

export interface VirtualListHandle {
  scrollToTop: (smooth?: boolean) => void;
}

export interface VirtualListProps<T> {
  items: T[];
  /** 定高（number）或按行取高（函数）。L13：分组头 44、日记卡 150 混合高度。 */
  itemHeight: number | ((item: T, index: number) => number);
  /** 稳定 key；缺省回退到索引（不推荐，虚拟化会错位）。 */
  keyOf?: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  overscan?: number;
  className?: string;
  onEndReached?: () => void;
  /** 滚动位置回调（用于“回到顶部”按钮等）。 */
  onScroll?: (scrollTop: number) => void;
  /** 命令式接口：滚动到顶部。 */
  apiRef?: MutableRefObject<VirtualListHandle | null>;
}

/** 变高虚拟列表：前缀偏移定位可见区间，上下用占位撑高，滚动容器自身。 */
export default function VirtualList<T>({
  items,
  itemHeight,
  keyOf,
  renderItem,
  overscan = 6,
  className,
  onEndReached,
  onScroll,
  apiRef,
}: VirtualListProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [vh, setVh] = useState(480);

  useEffect(() => {
    if (!apiRef) return;
    apiRef.current = {
      scrollToTop: (smooth = true) => {
        ref.current?.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
      },
    };
    return () => {
      apiRef.current = null;
    };
  }, [apiRef]);

  const heightAt = useMemo(() => {
    const fn: (item: T, index: number) => number =
      typeof itemHeight === "function" ? itemHeight : () => itemHeight;
    return (i: number) => {
      const it = items[i];
      return it === undefined ? 1 : Math.max(1, fn(it, i));
    };
  }, [itemHeight, items]);

  // 前缀和：offsets[i] = 第 i 行之顶；offsets[n] = 总高。
  const offsets = useMemo(() => {
    const off: number[] = new Array<number>(items.length + 1);
    off[0] = 0;
    for (let i = 0; i < items.length; i++) off[i + 1] = (off[i] ?? 0) + heightAt(i);
    return off;
  }, [items, heightAt]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setVh(el.clientHeight || 480);
    measure();
    const onScrollEvent = () => {
      setScrollTop(el.scrollTop);
      onScroll?.(el.scrollTop);
      if (onEndReached && el.scrollTop + el.clientHeight >= el.scrollHeight - 320) {
        onEndReached();
      }
    };
    el.addEventListener("scroll", onScrollEvent, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", onScrollEvent);
      ro?.disconnect();
    };
  }, [onEndReached, onScroll]);

  const totalH = offsets[items.length] ?? 0;

  // 起始行：二分找 offsets 中 <= scrollTop 的最后一行，再向上补 overscan。
  let start = upperBound(offsets, scrollTop) - 1;
  if (start < 0) start = 0;
  start = Math.max(0, start - overscan);
  // 结束行：向下累计到超出视口 + overscan。
  let end = start;
  const limit = scrollTop + vh;
  while (end < items.length && (offsets[end] ?? 0) < limit) end++;
  end = Math.min(items.length, end + overscan);

  const slice: ReactNode[] = [];
  for (let i = start; i < end; i++) {
    const it = items[i];
    if (it === undefined) continue;
    const key = keyOf ? keyOf(it, i) : String(i);
    slice.push(
      <div key={key} style={{ height: heightAt(i) }}>
        {renderItem(it, i)}
      </div>,
    );
  }

  return (
    <div
      ref={ref}
      className={className}
      style={{ overflowY: "auto", height: "100%", minHeight: 0 }}
    >
      <div style={{ height: offsets[start] ?? 0 }} />
      {slice}
      <div style={{ height: totalH - (offsets[end] ?? totalH) }} />
    </div>
  );
}

/** 返回 offsets 中第一个 > target 的下标（二分）。offsets 非降序。 */
function upperBound(offsets: number[], target: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((offsets[mid] ?? 0) <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
