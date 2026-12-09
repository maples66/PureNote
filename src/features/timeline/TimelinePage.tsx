import { useState } from "react";
import { Chip, EmptyState } from "../../components";
import { CATEGORIES } from "../types";
import type { PageProps } from "../types";
import "../pages.css";

/** 时间轴骨架：分类筛选 + 按年/月倒序。数据待 M1 §5.3 / M2 接入。 */
export default function TimelinePage({ onNavigate }: PageProps) {
  const [filter, setFilter] = useState("all");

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

      <EmptyState
        icon="book-open"
        title="还没有日记"
        description="写下的第一篇会按时间出现在这里，支持图片、音频与视频。"
        action={<Chip onClick={() => onNavigate("write")}>开始写今天 →</Chip>}
      />
    </section>
  );
}
