import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

/**
 * 空文档占位提示：文档为空（仅一个空段落/标题）时，在正文区显示占位文字；
 * 一旦有内容即消失。占位是装饰（非可编辑文本），点击后光标顶格、不残留提示字符。
 */
export const placeholderKey = new PluginKey("purenote-placeholder");

function build(state: EditorState, text: string): DecorationSet {
  const first = state.doc.firstChild;
  const isEmptyDoc =
    !!first &&
    state.doc.childCount === 1 &&
    first.content.size === 0 &&
    (first.type.name === "paragraph" || first.type.name === "heading");
  if (!first || !isEmptyDoc) return DecorationSet.empty;

  const pos = first.isInline ? 0 : 1;
  const deco = Decoration.node(pos, pos + first.nodeSize, {
    class: "sj-pm-empty",
    "data-placeholder": text,
  });
  return DecorationSet.create(state.doc, [deco]);
}

export function placeholderPlugin(text: string): Plugin {
  return new Plugin({
    key: placeholderKey,
    props: {
      // 直接从 state 计算，避免插件 state 初始化时序导致的偶发不显示（L5）。
      decorations: (state) => build(state, text),
    },
  });
}
