import { useState } from "react";
import { Chip, Icon, IconButton, Popover, PopoverItem, Sheet, useToast } from "../../components";
import { CATEGORIES } from "../types";
import type { PageProps } from "../types";
import "../pages.css";
import "./editor.css";

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
const PHRASES = ["把日子写成自己的诗", "慢慢写，比较快", "日常即永恒", "留一点空白给明天"];
const INSERT_ITEMS = [
  { icon: "image", label: "图片" },
  { icon: "upload", label: "拍照 / 上传" },
  { icon: "mic", label: "音频" },
  { icon: "video", label: "视频" },
  { icon: "quote", label: "引用" },
  { icon: "list", label: "列表" },
] as const;

/** 首页编辑器骨架：日期 + 分类 + 题记 + 标题 + 正文（内核 §5.4 接入）+ 三级工具栏。 */
export default function EditorPage(_props: PageProps) {
  const toast = useToast();
  const [category, setCategory] = useState(CATEGORIES[1] ?? CATEGORIES[0]!);
  const [phraseIdx, setPhraseIdx] = useState(0);
  const [showEpigraph, setShowEpigraph] = useState(true);
  const [insertOpen, setInsertOpen] = useState(false);
  const [title, setTitle] = useState("");

  const now = new Date();
  const dateLabel = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 · 星期${WEEK[now.getDay()] ?? ""}`;

  const pending = (what: string) => toast(`${what}将随编辑器内核（M1 §5.4）接入`, "default");

  return (
    <section className="sj-page">
      <div className="sj-ed-head">
        <div className="sj-ed-datenav">
          <IconButton icon="chevron-left" label="前一天" onClick={() => pending("日期切换")} />
          <strong>{dateLabel}</strong>
          <IconButton icon="chevron-right" label="后一天" onClick={() => pending("日期切换")} />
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
          <Chip active>{category.label}</Chip>
          <Popover label="更多操作" trigger={<Icon name="more-horizontal" size={20} />}>
            <PopoverItem
              icon="pen-line"
              onClick={() => {
                setShowEpigraph((s) => !s);
                toast(showEpigraph ? "已关闭题记" : "已显示题记");
              }}
            >
              {showEpigraph ? "关闭题记" : "显示题记"}
            </PopoverItem>
            <PopoverItem
              icon="book-open"
              onClick={() => setPhraseIdx((i) => (i + 1) % PHRASES.length)}
            >
              换一句题记
            </PopoverItem>
            <PopoverItem icon="trash" tone="danger" onClick={() => pending("删除")}>
              删除本篇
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

      <input
        className="sj-ed-title"
        placeholder="给今天一个标题（可选）"
        value={title}
        onChange={(e) => setTitle(e.currentTarget.value)}
        aria-label="日记标题"
      />

      <div className="sj-ed-body">
        <div>
          <p>正文编辑区</p>
          <p className="sj-note">ProseMirror 写作内核将在 M1 §5.4 接入，当前为界面骨架。</p>
        </div>
      </div>

      <div className="sj-ed-toolbar" role="toolbar" aria-label="编辑工具栏">
        <IconButton icon="bold" label="加粗" onClick={() => pending("加粗")} />
        <IconButton icon="italic" label="斜体" onClick={() => pending("斜体")} />
        <IconButton icon="underline" label="下划线" onClick={() => pending("下划线")} />
        <button type="button" className="sj-tool-text" onClick={() => pending("标题")} title="标题">
          H
        </button>
        <IconButton icon="list" label="列表" onClick={() => pending("列表")} />
        <span className="sj-ed-tool-divider" aria-hidden />
        <IconButton icon="quote" label="引用" onClick={() => pending("引用")} />
        <IconButton icon="plus" label="插入" onClick={() => setInsertOpen(true)} />
        <Popover label="更多格式" trigger={<Icon name="more-horizontal" size={18} />}>
          <PopoverItem onClick={() => pending("删除线")}>删除线</PopoverItem>
          <PopoverItem onClick={() => pending("高亮")}>高亮</PopoverItem>
          <PopoverItem onClick={() => pending("文字颜色")}>文字颜色</PopoverItem>
          <PopoverItem onClick={() => pending("链接")}>链接</PopoverItem>
          <PopoverItem onClick={() => pending("清除格式")}>清除格式</PopoverItem>
        </Popover>
      </div>

      <div className="sj-ed-foot">
        <span className="sj-note">字数统计待内核接入</span>
        <span className="sj-note">未保存 · 内核接入后自动保存</span>
      </div>

      <Sheet open={insertOpen} onClose={() => setInsertOpen(false)} title="插入">
        <div className="sj-insert-grid">
          {INSERT_ITEMS.map((it) => (
            <button
              key={it.label}
              type="button"
              className="sj-insert-item"
              onClick={() => {
                setInsertOpen(false);
                pending(it.label);
              }}
            >
              <Icon name={it.icon} size={22} />
              <span>{it.label}</span>
            </button>
          ))}
        </div>
        <p className="sj-note" style={{ marginTop: 12 }}>
          媒体插入依赖 M1 §5.4 / M3 §5.6，当前为界面骨架。
        </p>
      </Sheet>
    </section>
  );
}
