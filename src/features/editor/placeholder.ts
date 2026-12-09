import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

/**
 * 空文档占位提示：光标进入编辑区、或已有内容时自动隐藏，避免把提示当正文、
 * 也保证点击后光标顶格（占位不是可编辑文本）。
 */
export const placeholderKey = new PluginKey("sujian-placeholder");

export function placeholderPlugin(text: string): Plugin {
  return new Plugin({
    key: placeholderKey,
    state: {
      init(_, state) {
        return build(state, text);
      },
      apply(tr, old, prevState, state) {
        if (!tr.docChanged && !tr.selectionSet && prevState === state) return old;
        return build(state, text);
      },
    },
    props: {
      decorations(state) {
        return (this as Plugin).getState(state) as DecorationSet | undefined;
      },
    },
  });
}

function build(state: EditorState, text: string): DecorationSet {
  const isEmptyDoc =
    state.doc.childCount === 0 ||
    (state.doc.childCount === 1 &&
      state.doc.firstChild?.content.size === 0 &&
      (state.doc.firstChild?.type.name === "paragraph" ||
        state.doc.firstChild?.type.name === "heading"));
  if (!isEmptyDoc) return DecorationSet.empty;

  const first = state.doc.firstChild;
  if (!first) return DecorationSet.empty;
  const pos = first.isInline ? 0 : 1;
  const deco = Decoration.node(pos, pos + first.nodeSize, {
    class: "sj-pm-empty",
    "data-placeholder": text,
  });
  return DecorationSet.create(state.doc, [deco]);
}
