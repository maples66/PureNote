import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

/**
 * 空文档占位提示：光标进入编辑区、或已有内容时自动隐藏，避免把提示当正文、
 * 也保证点击后光标顶格（占位不是可编辑文本）。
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
  // 用闭包引用 plugin 自身（不能用 this，decorations 调用时 this 非插件）。
  const plugin: Plugin = new Plugin({
    key: placeholderKey,
    state: {
      init: (_config, state) => build(state, text),
      apply: (tr, _value, _old, state) => {
        if (!tr.docChanged && !tr.selectionSet) return _value;
        return build(state, text);
      },
    },
    props: {
      decorations: (state) => plugin.getState(state) as DecorationSet | undefined,
    },
  });
  return plugin;
}
