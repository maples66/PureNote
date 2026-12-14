import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Button, Chip, Dialog, EmptyState, Icon, IconButton } from "../../components";
import { getEntryByDate, isTauri, timelinePage } from "../../ipc/client";
import type { EntryDTO, TimelineEntryDTO } from "../../ipc/types";
import { docFromJson, plainTextOf } from "../editor/serialize";
import { labelOf, useCategories } from "../useCategories";
import { useMediaQuery } from "../useMediaQuery";
import type { PageProps } from "../types";
import DayCard from "./DayCard";
import VirtualList, { type VirtualListHandle } from "./VirtualList";
import { groupByDay, type DayGroup } from "./grouping";
import "../pages.css";
import "./timeline.css";

const PAGE = 30;

type Cursor = { entryDate: string; createdAt: number; id: string } | null;

type Row =
  | {
      kind: "month";
      key: string;
      monthKey: string;
      year: number;
      month: number;
      collapsed: boolean;
    }
  | {
      kind: "day";
      key: string;
      day: DayGroup;
      side: "left" | "right";
      hasCover: boolean;
    };

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (dt: Date) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;

function hasVisual(day: DayGroup): boolean {
  return day.items.some((i) => i.coverKind === "image" || i.coverKind === "video");
}

/** 预览正文：按需取整篇，展示标题/封面/全文。 */
function PreviewBody({ item }: { item: TimelineEntryDTO }) {
  const [entry, setEntry] = useState<EntryDTO | null>(null);
  useEffect(() => {
    let cancelled = false;
    getEntryByDate(item.entryDate, item.categoryKey)
      .then((e) => !cancelled && setEntry(e))
      .catch(() => !cancelled && setEntry(null));
    return () => {
      cancelled = true;
    };
  }, [item.id, item.entryDate, item.categoryKey]);

  const text = entry ? plainTextOf(docFromJson(entry.bodyJson)) : "";
  const title = entry?.title ?? item.title;
  const path = item.coverPath;
  const src = path && isTauri() ? convertFileSrc(path) : null;
  const imgSrc =
    item.coverKind === "image" && src
      ? src.endsWith(".webp")
        ? `${src.slice(0, -".webp".length)}.t256.webp`
        : src
      : null;

  return (
    <div className="sj-tl-preview">
      {title && <h3 className="sj-tl-preview__title">{title}</h3>}
      {item.coverKind === "image" && imgSrc && (
        <img className="sj-tl-preview__media" src={imgSrc} alt="" />
      )}
      {item.coverKind === "video" && src && (
        <video
          className="sj-tl-preview__media"
          src={src}
          controls
          muted
          playsInline
          preload="metadata"
        />
      )}
      <p className="sj-tl-preview__text">{text || item.snippet || "（无正文）"}</p>
    </div>
  );
}

function MonthHeader({
  year,
  month,
  collapsed,
  onToggle,
}: {
  year: number;
  month: number;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="sj-tl-month">
      <button
        type="button"
        className="sj-tl-month__btn"
        aria-expanded={!collapsed}
        aria-label={`${year} 年 ${month} 月，${collapsed ? "展开" : "收起"}`}
        title={collapsed ? "展开这个月" : "收起这个月"}
        onClick={onToggle}
      >
        <span>
          {year} 年 {month} 月
        </span>
        <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={18} />
      </button>
    </div>
  );
}

/**
 * 时光轴：页头横向筛选 + 按月份分组的双列中轴卡片。
 * 保留后端游标分页、变高虚拟滚动、同日多分类切换与预览。
 */
export default function TimelinePage({ onNavigate }: PageProps) {
  const categories = useCategories();
  const [filter, setFilter] = useState("all");
  const [entries, setEntries] = useState<TimelineEntryDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [preview, setPreview] = useState<TimelineEntryDTO | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const cursorRef = useRef<Cursor>(null);
  const loadingRef = useRef(false);
  const listApi = useRef<VirtualListHandle | null>(null);
  const available = true; // 网页预览注入演示数据；APK(Tauri) 走真实后端
  const narrow = useMediaQuery("(max-width: 1100px)");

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

  const days = useMemo<DayGroup[]>(() => {
    const shown = filter === "all" ? entries : entries.filter((e) => e.categoryKey === filter);
    return groupByDay(shown);
  }, [entries, filter]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    let lastMonth = "";
    let dayIndex = 0;
    for (const day of days) {
      const monthKey = day.date.slice(0, 7);
      if (monthKey !== lastMonth) {
        const [y, m] = monthKey.split("-").map(Number);
        out.push({
          kind: "month",
          key: `m-${monthKey}`,
          monthKey,
          year: y || 1970,
          month: m || 1,
          collapsed: collapsed.has(monthKey),
        });
        lastMonth = monthKey;
      }
      if (collapsed.has(monthKey)) continue;
      out.push({
        kind: "day",
        key: `d-${day.date}`,
        day,
        side: dayIndex % 2 === 0 ? "right" : "left",
        hasCover: hasVisual(day),
      });
      dayIndex += 1;
    }
    return out;
  }, [days, collapsed]);

  const rowHeight = useCallback(
    (row: Row) => {
      if (row.kind === "month") {
        if (row.collapsed) return narrow ? 46 : 54;
        return narrow ? 64 : 90;
      }
      if (narrow) return row.hasCover ? 204 : 188;
      return row.hasCover ? 156 : 132;
    },
    [narrow],
  );

  const toggleMonth = (monthKey: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(monthKey)) next.delete(monthKey);
      else next.add(monthKey);
      return next;
    });
  };

  const renderRow = useCallback(
    (row: Row) => {
      if (row.kind === "month") {
        return (
          <MonthHeader
            year={row.year}
            month={row.month}
            collapsed={row.collapsed}
            onToggle={() => toggleMonth(row.monthKey)}
          />
        );
      }
      return (
        <DayCard
          date={row.day.date}
          items={row.day.items}
          side={row.side}
          catLabel={(k) => labelOf(categories, k)}
          onOpen={(it) => setPreview(it)}
        />
      );
    },
    [categories, collapsed],
  );

  const goEdit = () => {
    if (!preview) return;
    onNavigate("write", {
      date: preview.entryDate,
      category: preview.categoryKey,
      entryId: preview.id,
    });
    setPreview(null);
  };

  const today = isoOf(new Date());
  const filterLabel = filter === "all" ? "" : labelOf(categories, filter);

  return (
    <section className="sj-page sj-page--timeline">
      <header className="sj-tl-head">
        <div className="sj-tl-heading">
          <h1 className="sj-tl-title">时光轴</h1>
          <p className="sj-tl-sub">记录每一天的美好</p>
        </div>

        <div className="sj-tl-controls">
          <div className="sj-tl-filters" role="group" aria-label="分类筛选">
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
          <div className="sj-tl-tools">
            <IconButton
              icon="calendar-days"
              label="打开日历"
              size={19}
              className="sj-tl-tool"
              onClick={() => onNavigate("calendar")}
            />
            <button
              type="button"
              className="sj-tl-today"
              onClick={() => onNavigate("write", { date: today })}
            >
              今天
            </button>
          </div>
        </div>
      </header>

      <div className="sj-tl-content">
        {!available ? (
          <div className="sj-tl-state">
            <EmptyState
              icon="book-open"
              title="时光轴需要在本应用内查看"
              description="你的日记保存在本机，请在桌面/移动端应用中回顾。"
              action={
                <Chip onClick={() => onNavigate("write")}>
                  开始写今天 <Icon name="arrow-right" size={16} className="sj-ic" />
                </Chip>
              }
            />
          </div>
        ) : loading && !loaded ? (
          <p className="sj-note sj-tl-loading">正在整理时光轴…</p>
        ) : entries.length === 0 ? (
          <div className="sj-tl-state">
            <EmptyState
              icon="book-open"
              title="还没有日记"
              description="写下的第一篇会按时间出现在这里。"
              action={
                <Chip onClick={() => onNavigate("write")}>
                  开始写今天 <Icon name="arrow-right" size={16} className="sj-ic" />
                </Chip>
              }
            />
          </div>
        ) : days.length === 0 ? (
          <div className="sj-tl-state">
            <EmptyState
              icon="filter"
              title={`「${filterLabel}」还没有记录`}
              description="换个分类看看，或者回到全部记录。"
              action={<Chip onClick={() => setFilter("all")}>查看全部</Chip>}
            />
          </div>
        ) : (
          <>
            <VirtualList
              key={filter}
              className="sj-tl-list"
              items={rows}
              keyOf={(row) => row.key}
              itemHeight={(row) => rowHeight(row)}
              renderItem={renderRow}
              onEndReached={loadMore}
              apiRef={listApi}
            />
            <button
              type="button"
              className="sj-tl-top"
              aria-label="回到顶部"
              title="回到顶部"
              onClick={() => listApi.current?.scrollToTop(true)}
            >
              <Icon name="arrow-up" size={20} />
            </button>
          </>
        )}
      </div>

      <Dialog
        open={!!preview}
        onClose={() => setPreview(null)}
        title={preview ? `${preview.entryDate} · ${labelOf(categories, preview.categoryKey)}` : ""}
        footer={
          <>
            <Button onClick={() => setPreview(null)}>关闭</Button>
            <Button variant="primary" onClick={goEdit}>
              去编辑
            </Button>
          </>
        }
      >
        {preview && <PreviewBody item={preview} />}
      </Dialog>
    </section>
  );
}
