import { useState } from "react";
import { Icon, Popover, PopoverItem } from "../../components";
import { CATEGORIES } from "../types";
import type { PageProps } from "../types";
import Editor from "./Editor";
import "../pages.css";
import "./editor.css";

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
const PHRASES = ["把日子写成自己的诗", "慢慢写，比较快", "日常即永恒", "留一点空白给明天"];

const pad = (n: number) => String(n).padStart(2, "0");

/** 首页编辑器：头部（日期/分类/更多）+ 可关闭题记 + 真实 ProseMirror 编辑区。 */
export default function EditorPage(_props: PageProps) {
  const [category, setCategory] = useState(CATEGORIES[1] ?? CATEGORIES[0]!);
  const [phraseIdx, setPhraseIdx] = useState(0);
  const [showEpigraph, setShowEpigraph] = useState(true);

  const now = new Date();
  const isoDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const dateLabel = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 · 星期${WEEK[now.getDay()] ?? ""}`;

  return (
    <section className="sj-page">
      <div className="sj-ed-head">
        <div className="sj-ed-datenav">
          <span>{dateLabel}</span>
        </div>
        <div className="sj-ed-cat">
          <Popover
            label="选择分类"
            trigger={<span className="sj-cat-dot" style={{ background: category.color }} />}
          >
            {CATEGORIES.map((c) => (
              <PopoverItem key={c.key} icon={c.icon} onClick={() => setCategory(c)}>
                <span className="sj-cat-dot" style={{ background: c.color }} />
                {c.label}
              </PopoverItem>
            ))}
          </Popover>
          <span className="sj-ed-cat-label">{category.label}</span>
          <Popover label="更多操作" trigger={<Icon name="more-horizontal" size={20} />}>
            <PopoverItem icon="pen-line" onClick={() => setShowEpigraph((s) => !s)}>
              {showEpigraph ? "关闭题记" : "显示题记"}
            </PopoverItem>
            <PopoverItem
              icon="book-open"
              onClick={() => setPhraseIdx((i) => (i + 1) % PHRASES.length)}
            >
              换一句题记
            </PopoverItem>
          </Popover>
        </div>
      </div>

      {showEpigraph && (
        <>
          <p className="sj-ed-epigraph">{PHRASES[phraseIdx]}</p>
          <p className="sj-ed-dateline">
            {now.getMonth() + 1}月 · 星期{WEEK[now.getDay()] ?? ""}
          </p>
          <div className="sj-ed-hairline" />
        </>
      )}

      <Editor date={isoDate} categoryKey={category.key} />
    </section>
  );
}
