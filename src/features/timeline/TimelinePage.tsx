import { useCallback, useEffect, useState } from "react";
import { Chip, EmptyState, Icon } from "../../components";
import { isTauri, timelinePage } from "../../ipc/client";
import type { TimelineEntryDTO } from "../../ipc/types";
import { CATEGORIES } from "../types";
import type { PageProps } from "../types";
import { groupTimelineEntries } from "./grouping";
import "../pages.css";

const COVER_ICON: Record<string, string> = { video: "video", image: "image", audio: "headphones" };
const PAGE = 30;

/** 时间轴：按年/月倒序分组，媒体封面优先级 video>image>audio；分页加载。 */
export default function TimelinePage({ onNavigate }: PageProps) {
  const [filter, setFilter] = useState("all");
  const [entries, setEntries] = useState<TimelineEntryDTO[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const available = isTauri();

  const load = useCallback(
    (before?: string) => {
      if (!available) return;
      setLoading(true);
      timelinePage(before ?? null, PAGE)
        .then((page) => {
          setEntries((prev) => (before ? [...prev, ...page] : page));
          setCursor(page.length < PAGE ? null : (page[page.length - 1]?.entryDate ?? null));
          setLoaded(true);
        })
        .catch(() => setLoaded(true))
        .finally(() => setLoading(false));
    },
    [available],
  );

  useEffect(() => {
    load();
  }, [load]);

  const groups = groupTimelineEntries(entries);

  return (
    <section className="sj-page">
      <h1 className="sj-page-title">时间轴</h1>
      <p className="sj-page-sub">沿着时间，慢慢回看写过的日子。</p>

      <div className="sj-filters">
        <Chip active={filter === "all"} onClick={() => setFilter("all")}>
          全部
        </Chip>
        {CATEGORIES.map((c) => (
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
        <>
          {groups.map((g) => (
            <div key={`${g.year}-${g.month}`}>
              <div className="sj-tl-group-head">
                {g.year} 年 · {g.month} 月
              </div>
              {g.items.map((it) => {
                const hasCover = !!it.coverKind;
                return (
                  <article
                    key={it.id}
                    className={hasCover ? "sj-tl-item" : "sj-tl-item sj-tl-item--text"}
                  >
                    {hasCover && (
                      <div className="sj-tl-cover" aria-hidden>
                        <Icon name={COVER_ICON[it.coverKind as string] ?? "image"} size={22} />
                      </div>
                    )}
                    <div>
                      <div className="sj-tl-meta">
                        {it.entryDate}
                        <span className="sj-cat-dot" style={{ background: it.categoryColor }} />
                        {it.categoryKey}
                        {it.mediaCount > 0 && <span>· {it.mediaCount} 媒体</span>}
                      </div>
                      {it.title && <div className="sj-tl-title">{it.title}</div>}
                      <div className="sj-tl-snippet">{it.snippet}</div>
                    </div>
                  </article>
                );
              })}
            </div>
          ))}
          {cursor && (
            <div className="sj-loadmore">
              <Chip onClick={() => load(cursor)} disabled={loading}>
                {loading ? "加载中…" : "加载更多"}
              </Chip>
            </div>
          )}
        </>
      )}
    </section>
  );
}
