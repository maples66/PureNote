import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Icon } from "../components";
import VideoCover from "../components/VideoCover";
import { isTauri, timelinePage, type TimelineCursor } from "../ipc/client";
import type { TimelineEntryDTO } from "../ipc/types";
import { labelOf, useCategories } from "../features/useCategories";
import { lunarOf, dateFromIso } from "../features/editor/lunar";
import type { PageProps } from "../features/types";
import "./mobile-timeline.css";

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

function thumb(entry: TimelineEntryDTO): string | null {
  const path = entry.coverPath;
  if (!path || !isTauri()) return null;
  const src =
    entry.coverKind === "image" && path.endsWith(".webp")
      ? `${path.slice(0, -".webp".length)}.t256.webp`
      : path;
  return convertFileSrc(src);
}

function Cover({ entry }: { entry: TimelineEntryDTO }) {
  if (entry.coverKind !== "video" && entry.coverKind !== "image") return null;
  if (entry.coverKind === "video") {
    return (
      <div className="sj-mt-thumb sj-mt-thumb--video">
        <span className="sj-mt-thumb-fb">
          <Icon name="video" size={26} />
        </span>
        <VideoCover path={entry.coverPath ?? null} className="sj-mt-thumb-video" />
        <span className="sj-mt-play">
          <Icon name="play" size={16} />
        </span>
      </div>
    );
  }
  const url = thumb(entry);
  return (
    <div className="sj-mt-thumb sj-mt-thumb--image">
      {url ? (
        <img src={url} alt="" loading="lazy" />
      ) : (
        <span className="sj-mt-thumb-fb">
          <Icon name="image" size={26} />
        </span>
      )}
    </div>
  );
}

export default function MobileTimeline({ onNavigate }: PageProps) {
  const categories = useCategories();
  const [items, setItems] = useState<TimelineEntryDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const cursorRef = useRef<TimelineCursor | null>(null);
  const busyRef = useRef(false);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    try {
      const page = await timelinePage(cursorRef.current, 30);
      if (page.length === 0) {
        setDone(true);
      } else {
        const last = page[page.length - 1]!;
        cursorRef.current = {
          entryDate: last.entryDate,
          createdAt: last.createdAt,
          id: last.id,
        };
        setItems((prev) => [...prev, ...page]);
      }
    } catch {
      setDone(true);
    } finally {
      setLoading(false);
      busyRef.current = false;
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 触底加载
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !loading && !done) void load();
      },
      { root: scrollRef.current, rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [loading, done, load]);

  const days = useMemo(() => {
    const map = new Map<string, TimelineEntryDTO[]>();
    for (const it of items) {
      const arr = map.get(it.entryDate) ?? [];
      arr.push(it);
      map.set(it.entryDate, arr);
    }
    return [...map.entries()];
  }, [items]);

  // 每天一张卡片，左右滑动切换该天的不同分类。
  const [idxMap, setIdxMap] = useState<Record<string, number>>({});
  const swipeRef = useRef<{ date: string; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const startSwipe = (date: string, ev: TouchEvent) => {
    const t = ev.touches[0];
    if (t) swipeRef.current = { date, x: t.clientX, y: t.clientY };
  };
  const endSwipe = (date: string, ev: TouchEvent, len: number) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    if (!s || s.date !== date || len <= 1) return;
    const t = ev.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      suppressClick.current = true;
      setIdxMap((m) => {
        const cur = Math.min(m[date] ?? 0, len - 1);
        const next = (cur + (dx < 0 ? 1 : -1) + len) % len;
        return { ...m, [date]: next };
      });
    }
  };

  return (
    <div className="sj-mt" ref={scrollRef}>
      {days.map(([date, list]) => {
        const d = dateFromIso(date);
        const lunar = lunarOf(d);
        const idx = Math.min(idxMap[date] ?? 0, list.length - 1);
        const e = list[idx] ?? list[0]!;
        return (
          <section key={date} className="sj-mt-day">
            <header className="sj-mt-dayhead">
              <strong>
                {d.getMonth() + 1}月{d.getDate()}日
              </strong>
              <span>
                周{WEEK[d.getDay()]}
                {lunar ? ` · ${lunar.lunar}` : ""}
              </span>
            </header>
            <div className="sj-mt-cards">
              <button
                type="button"
                className="sj-mt-card"
                onTouchStart={(ev) => startSwipe(date, ev)}
                onTouchEnd={(ev) => endSwipe(date, ev, list.length)}
                onClick={() => {
                  if (suppressClick.current) {
                    suppressClick.current = false;
                    return;
                  }
                  onNavigate("write", {
                    date: e.entryDate,
                    category: e.categoryKey,
                    entryId: e.id,
                  });
                }}
              >
                <Cover entry={e} />
                <div className="sj-mt-card-body">
                  <span className="sj-mt-cat">
                    <span className="sj-cat-dot" style={{ background: e.categoryColor }} />
                    {labelOf(categories, e.categoryKey)}
                    {list.length > 1 && (
                      <b className="sj-mt-idx">
                        {idx + 1}/{list.length}
                      </b>
                    )}
                  </span>
                  {e.title && <h3 className="sj-mt-title">{e.title}</h3>}
                  <p className="sj-mt-snippet">{e.snippet || "（无正文）"}</p>
                </div>
              </button>
            </div>
          </section>
        );
      })}
      <div ref={sentinel} className="sj-mt-sentinel">
        {loading ? "加载中…" : done ? "没有更多了" : ""}
      </div>
    </div>
  );
}
