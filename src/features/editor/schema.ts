import { Schema, type MarkType, type NodeType, type NodeSpec } from "prosemirror-model";
import { marks as basicMarks, nodes as basicNodes } from "prosemirror-schema-basic";

/**
 * 素笺 ProseMirror Schema：在 prosemirror-schema-basic 的规格上扩展。
 * 复用 doc/text/paragraph/heading/blockquote/code_block/horizontal_rule/hard_break 与
 * marks strong/em/code/link；补齐 bullet_list/ordered_list/list_item；
 * 追加 underline/strike/highlight/textColor 标记与 image/audio/video 媒体块节点。
 */
const listSpecs: Record<string, NodeSpec> = {
  bullet_list: {
    content: "list_item+",
    group: "block",
    parseDOM: [{ tag: "ul" }],
    toDOM: () => ["ul", 0],
  },
  ordered_list: {
    content: "list_item+",
    group: "block",
    attrs: { order: { default: 1 }, start: { default: 1 } },
    parseDOM: [
      {
        tag: "ol",
        getAttrs: (dom) => ({ start: +((dom as HTMLElement).getAttribute("start") || "1") }),
      },
    ],
    toDOM: (node) => ["ol", { start: node.attrs.start as number }, 0],
  },
  list_item: {
    content: "paragraph block*",
    parseDOM: [
      {
        tag: "li",
        // 任务清单的 li 交给 task_item 解析，避免二者争抢同一 <li>。
        getAttrs: (dom) =>
          (dom as HTMLElement).parentElement?.getAttribute("data-type") === "task-list"
            ? false
            : null,
      },
    ],
    toDOM: () => ["li", 0],
  },
};

// 内联可勾选清单（备忘录“子任务”直接写在正文里）。
const taskSpecs: Record<string, NodeSpec> = {
  task_list: {
    content: "task_item+",
    group: "block",
    parseDOM: [{ tag: "ul[data-type='task-list']" }],
    toDOM: () => ["ul", { "data-type": "task-list", class: "sj-tasklist" }, 0],
  },
  task_item: {
    content: "paragraph block*",
    group: "task_item",
    defining: true,
    attrs: { checked: { default: false } },
    parseDOM: [
      {
        tag: "li",
        getAttrs: (dom) =>
          (dom as HTMLElement).parentElement?.getAttribute("data-type") === "task-list"
            ? { checked: (dom as HTMLElement).getAttribute("data-checked") === "true" }
            : false,
      },
    ],
    toDOM: (node) => ["li", { "data-checked": node.attrs.checked ? "true" : "false" }, 0],
  },
};

const mediaSpecs: Record<string, NodeSpec> = {
  // 媒体节点只存 mediaId 与展示属性，不内嵌二进制（与 §5.3 契约一致）。
  image: {
    attrs: {
      mediaId: { default: null },
      src: { default: "" },
      alt: { default: "" },
      // #3：拖拽缩放后的显示宽度（px，null=自适应）。高度按纵横比 auto。
      width: { default: null },
    },
    group: "block",
    parseDOM: [
      {
        tag: "img[src]",
        getAttrs: (dom) => {
          const el = dom as HTMLElement;
          const w = parseInt(el.style.width || el.getAttribute("width") || "", 10);
          return {
            src: el.getAttribute("src") || "",
            alt: el.getAttribute("alt") || "",
            mediaId: el.getAttribute("data-media-id") || null,
            width: Number.isFinite(w) ? w : null,
          };
        },
      },
    ],
    toDOM: (node) => {
      const w = node.attrs.width as number | null;
      const attrs: Record<string, string> = {
        src: node.attrs.src as string,
        alt: node.attrs.alt as string,
        "data-media-id": (node.attrs.mediaId as string | null) ?? "",
      };
      if (typeof w === "number") attrs.style = `width:${w}px`;
      return ["img", attrs];
    },
  },
  audio: {
    attrs: {
      mediaId: { default: null },
      src: { default: "" },
      durationMs: { default: null },
      // 播客/音频卡片的展示元数据；用户可在卡片内直接编辑标题与作者。
      title: { default: "" },
      artist: { default: "" },
      cover: { default: "" },
      // 手动调整后的卡片宽度（px，null=自适应整行）；据此自动切换显示模式。
      width: { default: null },
    },
    group: "block",
    parseDOM: [
      {
        tag: "div[data-node='audio']",
        getAttrs: (dom) => {
          const el = dom as HTMLElement;
          return {
            title: el.getAttribute("data-title") || "",
            artist: el.getAttribute("data-artist") || "",
            cover: el.getAttribute("data-cover") || "",
          };
        },
      },
    ],
    toDOM: (node) => [
      "div",
      {
        "data-node": "audio",
        "data-media-id": (node.attrs.mediaId as string | null) ?? "",
        "data-title": (node.attrs.title as string) ?? "",
        "data-artist": (node.attrs.artist as string) ?? "",
        "data-cover": (node.attrs.cover as string) ?? "",
      },
      "音频",
    ],
  },
  video: {
    attrs: {
      mediaId: { default: null },
      src: { default: "" },
      poster: { default: "" },
      // #2：拖拽缩放后的显示宽度（px，null=自适应），高度按纵横比 auto。
      width: { default: null },
    },
    group: "block",
    parseDOM: [{ tag: "div[data-node='video']" }],
    toDOM: (node) => [
      "div",
      { "data-node": "video", "data-media-id": (node.attrs.mediaId as string | null) ?? "" },
      "视频",
    ],
  },
};

export const sjSchema = new Schema({
  nodes: { ...basicNodes, ...listSpecs, ...taskSpecs, ...mediaSpecs },
  marks: {
    ...basicMarks,
    underline: { parseDOM: [{ tag: "u" }], toDOM: () => ["u", 0] },
    strike: { parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }], toDOM: () => ["s", 0] },
    highlight: { parseDOM: [{ tag: "mark" }], toDOM: () => ["mark", 0] },
    textColor: {
      attrs: { color: { default: null } },
      parseDOM: [{ style: "color", getAttrs: (v) => ({ color: String(v) }) }],
      toDOM: (node) => ["span", { style: `color:${node.attrs.color as string}` }, 0],
    },
  },
});

export function markType(name: string): MarkType | undefined {
  return sjSchema.marks[name];
}
export function nodeType(name: string): NodeType | undefined {
  return sjSchema.nodes[name];
}

/** 类型安全访问器（`noUncheckedIndexedAccess` 下避免到处 `!`）。 */
export function N(name: string): NodeType {
  const t = sjSchema.nodes[name];
  if (!t) throw new Error(`unknown node type: ${name}`);
  return t;
}
export function M(name: string): MarkType {
  const t = sjSchema.marks[name];
  if (!t) throw new Error(`unknown mark type: ${name}`);
  return t;
}

export const HEADING_LEVELS = [1, 2, 3] as const;
