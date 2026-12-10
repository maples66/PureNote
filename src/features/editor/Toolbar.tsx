import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Divider, IconButton, Icon, Popover, PopoverItem } from "../../components";
import type { EditorSnapshotView } from "./controller";

export interface ToolbarProps {
  snap: EditorSnapshotView;
  toggleMark: (name: string) => void;
  setParagraph: () => void;
  setHeading: (level: number) => void;
  toggleBlockquote: () => void;
  toggleList: (ordered: boolean) => void;
  toggleCode: () => void;
  clearMarks: () => void;
  toggleColor: (color: string) => void;
  insertHr: () => void;
  insertImage: () => void;
  insertAudio: () => void;
  insertVideo: () => void;
  undo: () => void;
  redo: () => void;
  toggleReading: () => void;
}

const COLORS = ["#a94e3b", "#2f7d5b", "#2b6cb0", "#b7791f", "#6f6a60"];

interface Tool {
  key: string;
  menu: string;
  aria: string;
  title?: string;
  inline: ReactNode;
  active: boolean;
  run: () => void;
}

/**
 * 编辑工具栏：常用工具优先内联显示；一行放不下时，按可用宽度把靠后的工具自动收纳进「更多」，
 * 不再换行。宽度足够时尽量直接显示全部工具（design-spec §5.1 / §5.4）。
 */
export function Toolbar(props: ToolbarProps) {
  const { snap } = props;
  const markActive = (name: string) => snap.marks.includes(name);
  const headingLevel =
    snap.blockType === "heading"
      ? "heading"
      : snap.blockType === "paragraph"
        ? "p"
        : snap.blockType;

  const tools: Tool[] = [
    {
      key: "strong",
      menu: "加粗",
      aria: "加粗",
      title: "加粗 (Ctrl/⌘+B)",
      inline: <strong>B</strong>,
      active: markActive("strong"),
      run: () => props.toggleMark("strong"),
    },
    {
      key: "em",
      menu: "斜体",
      aria: "斜体",
      title: "斜体 (Ctrl/⌘+I)",
      inline: <em>I</em>,
      active: markActive("em"),
      run: () => props.toggleMark("em"),
    },
    {
      key: "underline",
      menu: "下划线",
      aria: "下划线",
      title: "下划线 (Ctrl/⌘+U)",
      inline: <u>U</u>,
      active: markActive("underline"),
      run: () => props.toggleMark("underline"),
    },
    {
      key: "heading",
      menu: "标题",
      aria: "标题或段落",
      title: headingLevel === "heading" ? "转为正文" : "标题",
      inline: <>H</>,
      active: headingLevel === "heading",
      run: () => (headingLevel === "heading" ? props.setParagraph() : props.setHeading(2)),
    },
    {
      key: "bullet",
      menu: "无序列表",
      aria: "无序列表",
      inline: <Icon name="list" size={18} />,
      active: snap.blockType === "bullet_list",
      run: () => props.toggleList(false),
    },
    {
      key: "ordered",
      menu: "有序列表",
      aria: "有序列表",
      inline: <Icon name="list-ordered" size={18} />,
      active: snap.blockType === "ordered_list",
      run: () => props.toggleList(true),
    },
    {
      key: "strike",
      menu: "删除线",
      aria: "删除线",
      inline: <Icon name="strikethrough" size={18} />,
      active: markActive("strike"),
      run: () => props.toggleMark("strike"),
    },
    {
      key: "highlight",
      menu: "高亮",
      aria: "高亮",
      inline: <Icon name="highlight" size={18} />,
      active: markActive("highlight"),
      run: () => props.toggleMark("highlight"),
    },
    {
      key: "quote",
      menu: "引用",
      aria: "引用",
      inline: <Icon name="quote" size={18} />,
      active: snap.blockType === "blockquote",
      run: () => props.toggleBlockquote(),
    },
    {
      key: "code",
      menu: "代码块",
      aria: "代码块",
      inline: <Icon name="code" size={18} />,
      active: snap.blockType === "code_block",
      run: () => props.toggleCode(),
    },
    {
      key: "clear",
      menu: "清除格式",
      aria: "清除格式",
      inline: <Icon name="eraser" size={18} />,
      active: false,
      run: () => props.clearMarks(),
    },
  ];

  // 动态收纳：测量工具栏可用宽度，决定内联显示前多少项，其余进「更多」。
  const barRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(tools.length);
  const total = tools.length;
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (!w) return;
      // 预留：撤销+重做(2×36) + 分隔 + 更多(36) + 插入(36) + 阅读(~78) + 间距。
      const reserved = 72 + 12 + 36 + 36 + 78 + 24;
      const avail = Math.max(0, w - reserved);
      const count = Math.max(0, Math.min(total, Math.floor(avail / 39)));
      setVisible(count);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [total]);

  if (snap.reading) {
    return (
      <div className="sj-reading-bar" role="toolbar" aria-label="阅读工具条">
        <span className="sj-note">阅读模式</span>
        <button type="button" className="sj-tool-btn" onClick={props.toggleReading}>
          <Icon name="pen-line" size={18} />
          <span className="sj-tool-lbl">退出阅读</span>
        </button>
      </div>
    );
  }

  const inline = tools.slice(0, visible);
  const overflow = tools.slice(visible);

  return (
    <div
      className="sj-ed-toolbar"
      role="toolbar"
      aria-label="编辑工具栏"
      ref={barRef}
      onMouseDown={(e) => e.preventDefault()}
    >
      <IconButton icon="undo" label="撤销" onClick={props.undo} disabled={!snap.canUndo} />
      <IconButton icon="redo" label="重做" onClick={props.redo} disabled={!snap.canRedo} />
      <Divider vertical />
      {inline.map((t) => (
        <button
          key={t.key}
          type="button"
          className={`sj-tool-btn${t.active ? " active" : ""}`}
          aria-label={t.aria}
          aria-pressed={t.active}
          title={t.title}
          onClick={t.run}
        >
          {t.inline}
        </button>
      ))}

      <Popover label="更多格式" trigger={<Icon name="more-horizontal" size={18} />}>
        {overflow.map((t) => (
          <PopoverItem key={t.key} onClick={t.run}>
            {t.menu}
          </PopoverItem>
        ))}
        <PopoverItem onClick={() => props.setHeading(1)}>大标题</PopoverItem>
        <PopoverItem onClick={() => props.setHeading(3)}>小标题</PopoverItem>
        <PopoverItem onClick={() => props.setParagraph()}>正文</PopoverItem>
        <div className="sj-color-row" role="group" aria-label="文字颜色">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className="sj-color-swatch"
              style={{ background: c }}
              aria-label={`文字颜色 ${c}`}
              title={`文字颜色 ${c}`}
              onClick={() => props.toggleColor(c)}
            />
          ))}
        </div>
      </Popover>

      <Popover label="插入" trigger={<Icon name="plus" size={18} />}>
        <PopoverItem icon="image" onClick={() => props.insertImage()}>
          图片
        </PopoverItem>
        <PopoverItem icon="mic" onClick={() => props.insertAudio()}>
          音频
        </PopoverItem>
        <PopoverItem icon="video" onClick={() => props.insertVideo()}>
          视频
        </PopoverItem>
        <PopoverItem icon="quote" onClick={() => props.toggleBlockquote()}>
          引用
        </PopoverItem>
        <PopoverItem onClick={() => props.insertHr()}>分割线</PopoverItem>
      </Popover>

      <span className="sj-toolbar-spacer" />
      <button
        type="button"
        className="sj-tool-btn"
        aria-label="阅读模式"
        aria-pressed={snap.reading}
        onClick={props.toggleReading}
      >
        <Icon name="book-open" size={18} />
        <span className="sj-tool-lbl">阅读</span>
      </button>
    </div>
  );
}
