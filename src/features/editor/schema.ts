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
    parseDOM: [{ tag: "li" }],
    toDOM: () => ["li", 0],
  },
};

const mediaSpecs: Record<string, NodeSpec> = {
  // 媒体节点只存 mediaId 与展示属性，不内嵌二进制（与 §5.3 契约一致）。
  image: {
    attrs: { mediaId: { default: null }, src: { default: "" }, alt: { default: "" } },
    group: "block",
    parseDOM: [
      {
        tag: "img[src]",
        getAttrs: (dom) => ({
          src: (dom as HTMLElement).getAttribute("src") || "",
          alt: (dom as HTMLElement).getAttribute("alt") || "",
          mediaId: (dom as HTMLElement).getAttribute("data-media-id") || null,
        }),
      },
    ],
    toDOM: (node) => [
      "img",
      {
        src: node.attrs.src as string,
        alt: node.attrs.alt as string,
        "data-media-id": (node.attrs.mediaId as string | null) ?? "",
      },
    ],
  },
  audio: {
    attrs: { mediaId: { default: null }, src: { default: "" }, durationMs: { default: null } },
    group: "block",
    parseDOM: [{ tag: "div[data-node='audio']" }],
    toDOM: (node) => [
      "div",
      { "data-node": "audio", "data-media-id": (node.attrs.mediaId as string | null) ?? "" },
      "音频",
    ],
  },
  video: {
    attrs: { mediaId: { default: null }, src: { default: "" }, poster: { default: "" } },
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
  nodes: { ...basicNodes, ...listSpecs, ...mediaSpecs },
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
