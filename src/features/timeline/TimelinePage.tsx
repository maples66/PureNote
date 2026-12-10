import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chip, EmptyState } from "../../components";
import { isTauri, timelinePage } from "../../ipc/client";
import type { TimelineEntryDTO } from "../../ipc/types";
import { labelOf, useCategories } from "../useCategories";
import type { PageProps } from "../types";
import DayCard from "./DayCard";
import VirtualList from "./VirtualList";
import { groupByDay, groupTimelineEntries } from "./grouping";
import "../pages.css";

const PAGE = 30;
const HEAD_H = 44;
const DAY_H = 150;

/** F4：复合游标 (entryDate, createdAt, id)，避免同日多分类在分页中途被跳过。 */
type Cursor = { entryDate: string; createdAt: number; id: string } | null;

type Row =
  | { key: string; kind: "head"; label: string }
  | { key: string; kind: "day"; day: ReturnType<typeof groupByDay>[number] };

/** 时间轴：按年/月倒序分组、同日多分类卡片内切换；变高虚拟滚动 + 触底加载。 */
export default function TimelinePage({ onNavigate }: PageProps) {
  const categories = useCategories();
  const [filter, setFilter] = useState("all");
  const [entries, setEntries] = useState<TimelineEntryDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const cursorRef = useRef<Cursor>(null);
  const loadingRef = useRef(false);
  const available = isTauri();

  const load = useCallback(
    (cursor: Cursor) => {
      if (!available || loadingRef.current) return;
      loadingRef.current = true;
      setLoading(true);
      timelinePage(cursor, PAGE)
        .then((page) => {
          setEntries((prev) => (cursor ? [...prev, ...page] : page));
          const last = page[page.length - 1];
          cursorRef.current =
            page.length < PAGE || !last
              ? null
              : { entryDate: last.entryDate, createdAt: last.createdAt, id: last.id };
          setLoaded(true);
        })
        .catch(() => setLoaded(true))
        .finally(() => {
          loadingRef.current = false;
          setLoading(false);
        });
    },
    [available],
  );

  useEffect(() => {
    load(null);
  }, [load]);

  const loadMore = useCallback(() => {
    if (cursorRef.current) load(cursorRef.current);
  }, [load]);

  const rows = useMemo<Row[]>(() => {
    const shown = filter === "all" ? entries : entries.filter((e) => e.categoryKey === filter);
    const out: Row[] = [];
    for (const g of groupTimelineEntries(shown)) {
      out.push({
        key: `h-${g.year}-${g.month}`,
        kind: "head",
        label: `${g.year} 年 · ${g.month} 月`,
      });
      for (const day of groupByDay(g.items)) {
        out.push({ key: `d-${day.date}`, kind: "day", day });
      }
    }
    return out;
  }, [entries, filter]);

  const renderRow = useCallback(
    (row: Row) => {
      if (row.kind === "head") return <div className="sj-tl-group-head">{row.label}</div>;
      return (
        <DayCard
          date={row.day.date}
          items={row.day.items}
          catLabel={(k) => labelOf(categories, k)}
          onOpen={(it) =>
            onNavigate("write", { date: row.day.date, category: it.categoryKey, entryId: it.id })
          }
        />
      );
    },
    [onNavigate, categories],
  );

  return (
    <section className="sj-page sj-page--timeline">
      <h1 className="sj-page-title">时间轴</h1>
      <p className="sj-page-sub">沿着时间，慢慢回看写过的日子。</p>

      <div className="sj-filters">
        <Chip active={filter === "all"} onClick={() => setFilter("all")}>
          全部
        </Chip>
        {categories.map((c) => (
          <Chip
            key={c.key}
            dot={c.color}
            active={filter === c.key}
            onClick={() => setFilter(c.key)}
          >
            {c.label}
          </Chip>
        ))}
      </div>

      {!available ? (
        <EmptyState
          icon="book-open"
          title="时间轴需要在本应用内查看"
          description="你的日记保存在本机，请在桌面/移动端应用中回顾。"
          action={<Chip onClick={() => onNavigate("write")}>开始写今天 →</Chip>}
        />
      ) : loading && !loaded ? (
        <p className="sj-note">加载中…</p>
      ) : entries.length === 0 ? (
        <EmptyState
          icon="book-open"
          title="还没有日记"
          description="写下的第一篇会按时间出现在这里。"
          action={<Chip onClick={() => onNavigate("write")}>开始写今天 →</Chip>}
        />
      ) : (
        <VirtualList
          className="sj-tl-list"
          items={rows}
          keyOf={(r) => r.key}
          itemHeight={(r) => (r.kind === "head" ? HEAD_H : DAY_H)}
          renderItem={renderRow}
          onEndReached={loadMore}
        />
      )}
    </section>
  );
}
