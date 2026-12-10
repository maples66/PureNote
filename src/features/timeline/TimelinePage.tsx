import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Button, Chip, Dialog, EmptyState } from "../../components";
import { getEntryByDate, isTauri, timelinePage } from "../../ipc/client";
import type { EntryDTO, TimelineEntryDTO } from "../../ipc/types";
import { docFromJson, plainTextOf } from "../editor/serialize";
import { labelOf, useCategories } from "../useCategories";
import type { PageProps } from "../types";
import DayCard from "./DayCard";
import VirtualList from "./VirtualList";
import { groupByDay, type DayGroup } from "./grouping";
import "../pages.css";

const PAGE = 30;
const NODE_H = 208;

type Cursor = { entryDate: string; createdAt: number; id: string } | null;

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

/**
 * 时间轴：中轴 + 左右交替节点；缩略媒体优先（视频>图片，忽略音频），外侧分类色点切换。
 * 顶部为竖排分类筛选（左上角），点击缩略弹出预览（可去编辑），大数据分批加载。
 */
export default function TimelinePage({ onNavigate }: PageProps) {
  const categories = useCategories();
  const [filter, setFilter] = useState("all");
  const [entries, setEntries] = useState<TimelineEntryDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [preview, setPreview] = useState<TimelineEntryDTO | null>(null);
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

  const days = useMemo<DayGroup[]>(() => {
    const shown = filter === "all" ? entries : entries.filter((e) => e.categoryKey === filter);
    return groupByDay(shown);
  }, [entries, filter]);

  const renderNode = useCallback(
    (day: DayGroup, index: number) => (
      <DayCard
        date={day.date}
        items={day.items}
        side={index % 2 === 0 ? "right" : "left"}
        catLabel={(k) => labelOf(categories, k)}
        onOpen={(it) => setPreview(it)}
      />
    ),
    [categories],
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

  return (
    <section className="sj-page sj-page--timeline">
      <div className="sj-tl-body">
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

        <div className="sj-tl-area">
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
              items={days}
              keyOf={(d) => `d-${d.date}`}
              itemHeight={() => NODE_H}
              renderItem={renderNode}
              onEndReached={loadMore}
            />
          )}
        </div>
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
