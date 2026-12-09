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

/** 编辑工具栏分层：一级常用、二级更多、插入独立（design-spec §5.1 / 实施计划 §5.4）。 */
export function Toolbar(props: ToolbarProps) {
  const { snap } = props;
  const markActive = (name: string) => snap.marks.includes(name);
  const headingLevel =
    snap.blockType === "heading"
      ? "heading"
      : snap.blockType === "paragraph"
        ? "p"
        : snap.blockType;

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

  return (
    <div
      className="sj-ed-toolbar"
      role="toolbar"
      aria-label="编辑工具栏"
      onMouseDown={(e) => e.preventDefault()}
    >
      <IconButton icon="chevron-left" label="撤销" onClick={props.undo} disabled={!snap.canUndo} />
      <IconButton icon="chevron-right" label="重做" onClick={props.redo} disabled={!snap.canRedo} />
      <Divider vertical />
      <button
        type="button"
        className={`sj-tool-btn${markActive("strong") ? " active" : ""}`}
        aria-label="加粗"
        aria-pressed={markActive("strong")}
        title="加粗 (Ctrl/⌘+B)"
        onClick={() => props.toggleMark("strong")}
      >
        <strong>B</strong>
      </button>
      <button
        type="button"
        className={`sj-tool-btn${markActive("em") ? " active" : ""}`}
        aria-label="斜体"
        aria-pressed={markActive("em")}
        title="斜体 (Ctrl/⌘+I)"
        onClick={() => props.toggleMark("em")}
      >
        <em>I</em>
      </button>
      <button
        type="button"
        className={`sj-tool-btn${markActive("underline") ? " active" : ""}`}
        aria-label="下划线"
        aria-pressed={markActive("underline")}
        title="下划线 (Ctrl/⌘+U)"
        onClick={() => props.toggleMark("underline")}
      >
        <u>U</u>
      </button>
      <button
        type="button"
        className={`sj-tool-btn${headingLevel === "heading" ? " active" : ""}`}
        aria-label="标题或段落"
        aria-pressed={headingLevel === "heading"}
        title={headingLevel === "heading" ? "转为正文" : "标题"}
        onClick={() => (headingLevel === "heading" ? props.setParagraph() : props.setHeading(2))}
      >
        H
      </button>
      <button
        type="button"
        className={`sj-tool-btn${snap.blockType === "bullet_list" ? " active" : ""}`}
        aria-label="无序列表"
        aria-pressed={snap.blockType === "bullet_list"}
        onClick={() => props.toggleList(false)}
      >
        <Icon name="list" size={18} />
      </button>

      <Divider vertical />

      <Popover label="更多格式" trigger={<Icon name="more-horizontal" size={18} />}>
        <PopoverItem onClick={() => props.toggleList(true)}>有序列表</PopoverItem>
        <PopoverItem onClick={() => props.toggleMark("strike")}>删除线</PopoverItem>
        <PopoverItem onClick={() => props.toggleMark("highlight")}>高亮</PopoverItem>
        <PopoverItem onClick={() => props.toggleBlockquote()}>引用</PopoverItem>
        <PopoverItem onClick={() => props.toggleCode()}>代码块</PopoverItem>
        <PopoverItem onClick={() => props.setHeading(1)}>大标题</PopoverItem>
        <PopoverItem onClick={() => props.setHeading(3)}>小标题</PopoverItem>
        <PopoverItem onClick={() => props.setParagraph()}>正文</PopoverItem>
        <PopoverItem onClick={() => props.clearMarks()}>清除格式</PopoverItem>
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
