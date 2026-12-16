import { useEffect, useState } from "react";
import {
  Button,
  Chip,
  EmptyState,
  Icon,
  PageHeader,
  SelectInput,
  TextInput,
} from "../../components";
import { searchEntries } from "../../ipc/client";
import type { SearchFilterDTO, SearchHitDTO } from "../../ipc/types";
import { labelOf, useCategories } from "../useCategories";
import type { PageProps } from "../types";
import "../pages.css";
import "./search.css";

const PAGE = 20;
const MEDIA_LABEL: Record<string, string> = {
  any: "任意媒体",
  image: "图片",
  audio: "音频",
  video: "视频",
};

/** YYYY-MM-DD → YYYY年M月D日。 */
function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${y}年${m}月${d}日`;
}

/** 搜索：全文检索 + 筛选 + 结果分页。 */
export default function SearchPage(props: PageProps) {
  const { onNavigate } = props;
  const categories = useCategories();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [media, setMedia] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [hits, setHits] = useState<SearchHitDTO[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const available = true; // 网页预览注入演示数据；APK(Tauri) 走真实后端

  const filter: SearchFilterDTO = {
    category: category || null,
    media: (media || null) as SearchFilterDTO["media"],
    dateFrom: dateFrom || null,
    dateTo: dateTo || null,
  };
  const filterCount = [category, media, dateFrom, dateTo].filter(Boolean).length;
  const hasFilters = filterCount > 0;

  useEffect(() => {
    if (!available) return;
    const q = query.trim();
    if (!q) {
      setHits([]);
      setHasMore(false);
      setLoading(false);
      setFailed(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setHits([]);
    setHasMore(false);
    setFailed(false);
    const t = setTimeout(() => {
      searchEntries(q, filter, 0, PAGE)
        .then((r) => alive && (setHits(r.hits), setHasMore(r.hasMore)))
        .catch(
          () =>
            alive &&
            (setHits([]), setHasMore(false), setFailed(true)),
        )
        .finally(() => alive && setLoading(false));
    }, 260);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, category, media, dateFrom, dateTo, available, attempt]);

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

  const openHit = (h: SearchHitDTO) => {
    onNavigate("write", {
      date: h.entryDate,
      category: h.categoryKey,
      entryId: h.entryId,
    });
  };

  const q = query.trim();
  const loadingFirst = loading && hits.length === 0;

  const mediaLabel = MEDIA_LABEL[media] ?? media;
  const dateLabel =
    dateFrom || dateTo ? `${dateFrom || "最早"} 至 ${dateTo || "今天"}` : "";

  return (
    <section className="sj-page sj-page--sub sj-search">
      <PageHeader title="搜索" subtitle="在写过的日子里，找回某个片段。" />

      <div className="sj-subscroll">
        <div className="sj-subinner sj-search__inner">
          <div className="sj-searchbar">
            <Icon name="search" size={20} />
            <input
              className="sj-searchbar__input"
              type="search"
              aria-label="搜索日记"
              placeholder="搜索标题、正文或关键词"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
            {query && (
              <button
                type="button"
                className="sj-searchbar__clear"
                aria-label="清空搜索"
                title="清空搜索"
                onClick={() => setQuery("")}
              >
                <Icon name="x-circle" size={18} />
              </button>
            )}
          </div>

          <div className="sj-search-tools">
            <button
              type="button"
              className={"sj-search-filterbtn" + (showFilters || hasFilters ? " is-active" : "")}
              aria-expanded={showFilters}
              onClick={() => setShowFilters((s) => !s)}
            >
              <Icon name="filter" size={15} />
              筛选
              {filterCount > 0 && <span className="sj-search-badge">{filterCount}</span>}
            </button>

            {category && (
              <Chip active onClick={() => setCategory("")}>
                分类：{labelOf(categories, category)}
                <Icon name="x-circle" size={14} />
              </Chip>
            )}
            {media && (
              <Chip active onClick={() => setMedia("")}>
                媒体：{mediaLabel}
                <Icon name="x-circle" size={14} />
              </Chip>
            )}
            {dateLabel && (
              <Chip active onClick={() => (setDateFrom(""), setDateTo(""))}>
                日期：{dateLabel}
                <Icon name="x-circle" size={14} />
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
              <SelectInput
                label="媒体"
                value={media}
                onChange={(e) => setMedia(e.currentTarget.value)}
              >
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
              <div className="sj-filter-panel__foot">
                <button
                  type="button"
                  className="sj-linkbtn"
                  onClick={clearFilters}
                  disabled={!hasFilters}
                >
                  清除筛选
                </button>
              </div>
            </div>
          )}

          {loadingFirst ? (
            <div className="sj-results" aria-busy="true" aria-label="正在检索">
              {[0, 1, 2].map((i) => (
                <div key={i} className="sj-result-skeleton" />
              ))}
            </div>
          ) : q === "" ? (
            <EmptyState
              icon="search"
              title="搜索你的日记"
              description="输入标题、正文或关键词，找回写过的片段。"
            />
          ) : failed ? (
            <EmptyState
              icon="search"
              title="搜索暂时不可用"
              description="请稍后再试，日记数据不会丢失。"
              action={
                <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
                  重试
                </Button>
              }
            />
          ) : hits.length === 0 ? (
            <EmptyState
              icon="search"
              title={`没有找到「${q}」`}
              description="试试更短的关键词，或调整筛选条件。"
              action={
                hasFilters ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    清除筛选
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <p className="sj-search-summary">
                找到 {hits.length}
                {hasMore ? "+" : ""} 条结果
              </p>
              <ul className="sj-results">
                {hits.map((h) => (
                  <li key={h.entryId}>
                    <button
                      type="button"
                      className="sj-result"
                      aria-label={`打开 ${h.entryDate} 的${labelOf(categories, h.categoryKey)}日记`}
                      onClick={() => openHit(h)}
                    >
                      <span className="sj-result__main">
                        <span className="sj-result__meta">
                          <span className="sj-result__date">{fmtDate(h.entryDate)}</span>
                          <span className="sj-result__cat">
                            <span className="sj-cat-dot" aria-hidden />
                            {labelOf(categories, h.categoryKey)}
                          </span>
                          {h.isConflict && <span className="sj-conflict-tag">冲突副本</span>}
                        </span>
                        {h.title && <span className="sj-result__title">{h.title}</span>}
                        <span
                          className="sj-result__snippet"
                          dangerouslySetInnerHTML={{ __html: h.snippet }}
                        />
                      </span>
                      <Icon name="chevron-right" size={18} className="sj-result__arrow" />
                    </button>
                  </li>
                ))}
              </ul>
              {hasMore && (
                <div className="sj-search-more">
                  <Button variant="secondary" loading={loading} onClick={loadMore}>
                    加载更多
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
