import { useEffect, useState } from "react";
import { Chip, EmptyState, TextInput } from "../../components";
import { isTauri, searchEntries } from "../../ipc/client";
import type { SearchHitDTO } from "../../ipc/types";
import type { PageProps } from "../types";
import "../pages.css";
import "./search.css";

/** 搜索：全文检索（FTS≥3 / 两字中文 LIKE 回退，后端 §5.5）。 */
export default function SearchPage(_props: PageProps) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHitDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const available = isTauri();

  useEffect(() => {
    if (!available) return;
    const q = query.trim();
    if (!q) {
      setHits([]);
      return;
    }
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      searchEntries(q)
        .then((r) => alive && setHits(r))
        .catch(() => alive && setHits([]))
        .finally(() => alive && setLoading(false));
    }, 260);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query, available]);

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
        <Chip active>全部时间</Chip>
        <Chip>选择分类</Chip>
        <Chip>含媒体</Chip>
      </div>

      {!available ? (
        <EmptyState
          icon="search"
          title="在应用内检索你的日记"
          description="全文检索依赖本地数据库，请在桌面/移动端应用中使用。"
        />
      ) : loading ? (
        <p className="sj-note">检索中…</p>
      ) : query.trim() === "" ? (
        <p className="sj-note">输入关键词开始查找。</p>
      ) : hits.length === 0 ? (
        <EmptyState
          icon="search"
          title={`未找到与「${query}」相关的日记`}
          description="试试更短的关键词，或按日期浏览。"
        />
      ) : (
        <ul className="sj-results">
          {hits.map((h) => (
            <li key={h.entryId} className="sj-result">
              <div className="sj-result-meta">
                {h.entryDate} · {h.categoryKey}
              </div>
              {h.title && <div className="sj-result-title">{h.title}</div>}
              <div
                className="sj-result-snip"
                // 后端 snippet 已安全包裹 <mark>，仅含检索摘要，不含密钥/正文之外的内容
                dangerouslySetInnerHTML={{ __html: h.snippet }}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
