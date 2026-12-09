import { useState } from "react";
import { Chip, EmptyState, TextInput } from "../../components";
import type { PageProps } from "../types";
import "../pages.css";

/** 搜索骨架：全文检索（FTS5 §5.5/M2）待接入，当前展示空态。 */
export default function SearchPage(_props: PageProps) {
  const [query, setQuery] = useState("");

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

      <EmptyState
        icon="search"
        title={query ? `未找到与「${query}」相关的日记` : "输入关键词开始查找"}
        description="全文检索与筛选将在 M2 §5.5 接入本地数据库后生效。"
      />
    </section>
  );
}
