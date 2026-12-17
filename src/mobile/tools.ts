export type MediaKind = "image" | "audio" | "video";

export interface ToolDef {
  id: string;
  label: string;
  icon?: string;
  text?: string;
  media?: MediaKind;
  /** 是否可在设置中隐藏（撤销/重做不可隐藏）。 */
  hideable: boolean;
}

/** 移动端编辑工具栏的工具定义（顺序即显示顺序）。 */
export const TOOL_DEFS: ToolDef[] = [
  { id: "undo", label: "撤销", icon: "undo", hideable: false },
  { id: "redo", label: "重做", icon: "redo", hideable: false },
  { id: "bold", label: "加粗", icon: "bold", hideable: true },
  { id: "italic", label: "斜体", icon: "italic", hideable: true },
  { id: "underline", label: "下划线", icon: "underline", hideable: true },
  { id: "strike", label: "删除线", icon: "strikethrough", hideable: true },
  { id: "highlight", label: "高亮", icon: "highlight", hideable: true },
  { id: "code", label: "代码", icon: "code", hideable: true },
  { id: "quote", label: "引用", icon: "quote", hideable: true },
  { id: "bullet", label: "无序列表", icon: "list", hideable: true },
  { id: "ordered", label: "有序列表", icon: "list-ordered", hideable: true },
  { id: "tasklist", label: "可勾选清单", icon: "check-circle", hideable: true },
  { id: "heading", label: "标题", text: "H", hideable: true },
  { id: "paragraph", label: "正文", text: "Aa", hideable: true },
  { id: "image", label: "插入图片", icon: "image", media: "image", hideable: true },
  { id: "audio", label: "插入音频", icon: "mic", media: "audio", hideable: true },
  { id: "video", label: "插入视频", icon: "video", media: "video", hideable: true },
  { id: "eraser", label: "清除格式", icon: "eraser", hideable: true },
  { id: "delete", label: "删除日记", icon: "trash", hideable: true },
];
