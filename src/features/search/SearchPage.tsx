import { useEffect, useState } from "react";
import { Chip, EmptyState, Icon, SelectInput, TextInput } from "../../components";
import { searchEntries } from "../../ipc/client";
import type { SearchFilterDTO, SearchHitDTO } from "../../ipc/types";
import { labelOf, useCategories } from "../useCategories";
import type { PageProps } from "../types";
import "../pages.css";
import "./search.css";

const PAGE = 20;

/** YYYY-MM-DD → YYYY年M月D日（F18 统一中文日期）。 */
function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${y}年${m}月${d}日`;
}

/** 搜索：全文检索 + 独立筛选面板（日期/分类/媒体）+ 结果分页（design-spec §5.4）。 */
export default function SearchPage(props: PageProps) {
  const { onNavigate } = props;
  const categories = useCategories();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("");
  const [media, setMedia] = useState<string>("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [hits, setHits] = useState<SearchHitDTO[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const available = true; // 网页预览注入演示数据；APK(Tauri) 走真实后端

  const filter: SearchFilterDTO = {
    category: category || null,
    media: (media || null) as SearchFilterDTO["media"],
    dateFrom: dateFrom || null,
    dateTo: dateTo || null,
  };

  useEffect(() => {
    if (!available) return;
    const q = query.trim();
    if (!q) {
      setHits([]);
      setHasMore(false);
      return;
    }
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      searchEntries(q, filter, 0, PAGE)
        .then((r) => alive && (setHits(r.hits), setHasMore(r.hasMore)))
        .catch(() => alive && setHits([]))
        .finally(() => alive && setLoading(false));
    }, 260);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, category, media, dateFrom, dateTo, available]);

  const loadMore = () => {
    const q = query.trim();
    if (!q) return;
    setLoading(true);
    searchEntries(q, filter, hits.length, PAGE)
      .then((r) => {
        setHits((prev) => [...prev, ...r.hits]);
        setHasMore(r.hasMore);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  };

  const clearFilters = () => {
    setCategory("");
    setMedia("");
    setDateFrom("");
    setDateTo("");
  };

  return (
    <section className="sj-page">
      <h1 className="sj-page-title">搜索</h1>
      <p className="sj-page-sub">在写过的日子里，找回某个片段。</p>

      <TextInput
        aria-label="搜索日记"
        placeholder="搜索日记内容、标题或关键词"
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />

      <div className="sj-filters" style={{ marginTop: 16 }}>
        <Chip active={showFilters} onClick={() => setShowFilters((s) => !s)}>
          筛选
        </Chip>
        {category && (
          <Chip active onClick={() => setCategory("")}>
            分类：{labelOf(categories, category)}{" "}
            <Icon name="x-circle" size={14} className="sj-ic" />
          </Chip>
        )}
        {media && (
          <Chip active onClick={() => setMedia("")}>
            含媒体 <Icon name="x-circle" size={14} className="sj-ic" />
          </Chip>
        )}
      </div>

      {showFilters && (
        <div className="sj-filter-panel">
          <SelectInput
            label="分类"
            value={category}
            onChange={(e) => setCategory(e.currentTarget.value)}
          >
            <option value="">全部分类</option>
            {categories.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </SelectInput>
          <SelectInput label="媒体" value={media} onChange={(e) => setMedia(e.currentTarget.value)}>
            <option value="">不限</option>
            <option value="any">含任意媒体</option>
            <option value="image">图片</option>
            <option value="audio">音频</option>
            <option value="video">视频</option>
          </SelectInput>
          <TextInput
            label="起始日期"
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.currentTarget.value)}
          />
          <TextInput
            label="结束日期"
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.currentTarget.value)}
          />
          <button type="button" className="sj-tool-btn" onClick={clearFilters}>
            清空筛选
          </button>
        </div>
      )}

      {!available ? (
        <EmptyState
          icon="search"
          title="在应用内检索你的日记"
          description="全文检索依赖本地数据库，请在桌面/移动端应用中使用。"
        />
      ) : loading && hits.length === 0 ? (
        <p className="sj-note">检索中…</p>
      ) : query.trim() === "" ? (
        <p className="sj-note">输入关键词开始查找。</p>
      ) : hits.length === 0 ? (
        <EmptyState
          icon="search"
          title={`未找到与「${query}」相关的日记`}
          description="试试更短的关键词，或清空筛选后按日期浏览。"
        />
      ) : (
        <>
          <ul className="sj-results">
            {hits.map((h) => (
              <li
                key={h.entryId}
                className="sj-result"
                role="button"
                tabIndex={0}
                aria-label={`打开 ${h.entryDate} 的日记`}
                onClick={() =>
                  onNavigate("write", {
                    date: h.entryDate,
                    category: h.categoryKey,
                    entryId: h.entryId,
                  })
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter")
                    onNavigate("write", {
                      date: h.entryDate,
                      category: h.categoryKey,
                      entryId: h.entryId,
                    });
                }}
              >
                <div className="sj-result-meta">
                  {fmtDate(h.entryDate)} · {labelOf(categories, h.categoryKey)}
                  {h.isConflict && <span className="sj-conflict-tag">冲突副本</span>}
                </div>
                {h.title && <div className="sj-result-title">{h.title}</div>}
                <div className="sj-result-snip" dangerouslySetInnerHTML={{ __html: h.snippet }} />
              </li>
            ))}
          </ul>
          {hasMore && (
            <div className="sj-loadmore">
              <Chip onClick={loadMore} disabled={loading}>
                {loading ? "加载中…" : "加载更多"}
              </Chip>
            </div>
          )}
        </>
      )}
    </section>
  );
}
