import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AllSelection, TextSelection } from "prosemirror-state";
import { EditorController, type PersistInput } from "./controller";
import { sjSchema, N, M } from "./schema";
import { countWords, docFromJson, emptyDoc, plainTextOf, snapshotOf } from "./serialize";

function mount(doc = emptyDoc()) {
  const el = document.createElement("div");
  document.body.append(el);
  const persisted: PersistInput[] = [];
  const drafts: PersistInput[] = [];
  const ctrl = new EditorController(
    el,
    {
      onPersist: async (i) => {
        persisted.push(i);
      },
      onDraft: async (i) => {
        drafts.push(i);
      },
      getTitle: () => "T",
    },
    doc,
  );
  return { ctrl, el, persisted, drafts };
}

describe("schema", () => {
  it("含全部 V1 nodes 与 marks", () => {
    for (const n of [
      "paragraph",
      "heading",
      "blockquote",
      "bullet_list",
      "ordered_list",
      "list_item",
      "code_block",
      "horizontal_rule",
      "image",
      "audio",
      "video",
    ]) {
      expect(N(n)).toBeTruthy();
    }
    for (const m of [
      "strong",
      "em",
      "underline",
      "strike",
      "highlight",
      "textColor",
      "code",
      "link",
    ]) {
      expect(M(m)).toBeTruthy();
    }
  });

  it("doc → JSON → doc 往返一致", () => {
    const json = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "标题" }] },
        { type: "paragraph", content: [{ type: "text", text: "正文" }] },
      ],
    };
    const node = sjSchema.nodeFromJSON(json);
    expect(JSON.stringify(node.toJSON())).toEqual(JSON.stringify(json));
  });

  it("docFromJson 对损坏输入回退空文档", () => {
    expect(() => docFromJson("{坏数据")).not.toThrow();
    expect(docFromJson("").childCount).toBe(1);
  });
});

describe("serialize / 字数", () => {
  it("纯文本按块换行、字数去空白（中文按字计）", () => {
    const node = docFromJson(
      JSON.stringify({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "今天 散步" }] },
          { type: "paragraph", content: [{ type: "text", text: "很好" }] },
        ],
      }),
    );
    expect(plainTextOf(node)).toBe("今天 散步\n很好");
    expect(countWords("今天 散步")).toBe(4);
    const snap = snapshotOf(node);
    expect(snap.wordCount).toBe(6);
    expect(snap.bodyJson).toContain("doc");
  });
});

describe("编辑器命令（经 EditorView）", () => {
  let t: ReturnType<typeof mount>;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    t?.ctrl.destroy();
    vi.useRealTimers();
  });

  it("toggleMark 给选区加粗并可撤销", () => {
    t = mount();
    t.ctrl.view.dispatch(t.ctrl.view.state.tr.insertText("abc"));
    t.ctrl.view.dispatch(
      t.ctrl.view.state.tr.setSelection(new AllSelection(t.ctrl.view.state.doc)),
    );
    t.ctrl.toggleMark("strong");
    expect(JSON.stringify(t.ctrl.view.state.doc.toJSON())).toContain("strong");
    expect(t.ctrl.getSnapshot().canUndo).toBe(true);
    t.ctrl.doUndo();
    expect(JSON.stringify(t.ctrl.view.state.doc.toJSON())).not.toContain("strong");
  });

  it("setHeading 生成二级标题", () => {
    t = mount();
    t.ctrl.view.dispatch(t.ctrl.view.state.tr.insertText("标题行"));
    t.ctrl.setHeading(2);
    expect(t.ctrl.view.state.doc.toJSON().content[0]?.type).toBe("heading");
  });

  it("toggleList 生成无序列表（list_item 内容约束修复回归）", () => {
    t = mount();
    t.ctrl.view.dispatch(t.ctrl.view.state.tr.insertText("项目一"));
    t.ctrl.toggleList(false);
    expect(JSON.stringify(t.ctrl.view.state.doc.toJSON())).toContain("bullet_list");
  });

  it("setHeading 只影响光标所在块", () => {
    t = mount(
      docFromJson(
        JSON.stringify({
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "第一段" }] },
            { type: "paragraph", content: [{ type: "text", text: "第二段" }] },
          ],
        }),
      ),
    );
    // 光标置于第一段开头（位置 1）
    t.ctrl.view.dispatch(
      t.ctrl.view.state.tr.setSelection(TextSelection.create(t.ctrl.view.state.doc, 1)),
    );
    t.ctrl.setHeading(2);
    const content = t.ctrl.view.state.doc.toJSON().content ?? [];
    expect(content[0]?.type).toBe("heading");
    expect(content[1]?.type).toBe("paragraph");
  });
});

describe("自动保存 / 草稿 / composition 守护", () => {
  let t: ReturnType<typeof mount>;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    t?.ctrl.destroy();
    vi.useRealTimers();
  });

  it("输入停止 800ms 后保存一次", async () => {
    t = mount();
    t.ctrl.view.dispatch(t.ctrl.view.state.tr.insertText("你好世界"));
    expect(t.ctrl.getSnapshot().saveState).toBe("dirty");
    expect(t.persisted).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(800);
    expect(t.persisted).toHaveLength(1);
    expect(t.persisted[0]?.plainText).toContain("你好世界");
  });

  it("保存失败时草稿仍按 3s 节流落盘", async () => {
    const el = document.createElement("div");
    document.body.append(el);
    const persisted: PersistInput[] = [];
    const drafts: PersistInput[] = [];
    const ctrl = new EditorController(
      el,
      {
        onPersist: async () => {
          throw new Error("offline");
        },
        onDraft: async (i) => {
          drafts.push(i);
        },
      },
      emptyDoc(),
    );
    ctrl.view.dispatch(ctrl.view.state.tr.insertText("草稿内容"));
    await vi.advanceTimersByTimeAsync(800);
    expect(persisted).toHaveLength(0); // onPersist 抛错，未记录成功
    expect(ctrl.getSnapshot().saveState).toBe("error");
    await vi.advanceTimersByTimeAsync(3000);
    expect(drafts.length).toBeGreaterThanOrEqual(1); // 草稿独立落盘
    ctrl.destroy();
  });

  it("composition 期间不保存，结束 800ms 后保存", async () => {
    t = mount();
    t.ctrl.view.dom.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    expect(t.ctrl.getSnapshot().composing).toBe(true);
    t.ctrl.view.dispatch(t.ctrl.view.state.tr.insertText("合成中"));
    await vi.advanceTimersByTimeAsync(800);
    expect(t.persisted).toHaveLength(0); // 守护生效
    t.ctrl.view.dom.dispatchEvent(new Event("compositionend", { bubbles: true }));
    expect(t.ctrl.getSnapshot().composing).toBe(false);
    await vi.advanceTimersByTimeAsync(800);
    expect(t.persisted.length).toBeGreaterThanOrEqual(1);
  });

  it("字数在 composition 结束前不更新", () => {
    t = mount();
    t.ctrl.view.dom.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    t.ctrl.view.dispatch(t.ctrl.view.state.tr.insertText("四个字"));
    expect(t.ctrl.getSnapshot().wordCount).toBe(0); // 合成期间冻结
  });

  it("loadDoc 重置为未保存且清空撤销栈", async () => {
    t = mount();
    t.ctrl.view.dispatch(t.ctrl.view.state.tr.insertText("x"));
    await vi.advanceTimersByTimeAsync(800);
    t.ctrl.loadDoc(emptyDoc());
    const snap = t.ctrl.getSnapshot();
    expect(snap.saveState).toBe("idle");
    expect(snap.wordCount).toBe(0);
    expect(snap.canUndo).toBe(false);
  });
});

describe("音视频 NodeView（§5.6）", () => {
  let t: ReturnType<typeof mount>;
  afterEach(() => {
    t?.ctrl.destroy();
  });

  it("video 节点渲染为带 controls 的 <video>", () => {
    t = mount();
    t.ctrl.insertMedia("video", {
      mediaId: "v1",
      src: "http://asset.localhost/v.mp4",
      poster: "",
    });
    const v = t.ctrl.view.dom.querySelector("video");
    expect(v).not.toBeNull();
    expect(v?.getAttribute("controls")).not.toBeNull();
    expect(v?.getAttribute("src")).toBe("http://asset.localhost/v.mp4");
  });

  it("audio 节点渲染为带 controls 的 <audio>", () => {
    t = mount();
    t.ctrl.insertMedia("audio", {
      mediaId: "a1",
      src: "http://asset.localhost/a.mp3",
      durationMs: null,
    });
    const a = t.ctrl.view.dom.querySelector("audio");
    expect(a).not.toBeNull();
    expect(a?.getAttribute("src")).toBe("http://asset.localhost/a.mp3");
  });

  it("无 src 时渲染占位提示而非空元素", () => {
    t = mount();
    t.ctrl.insertMedia("video", { mediaId: "", src: "", poster: "" });
    expect(t.ctrl.view.dom.querySelector("video")).toBeNull();
    expect(t.ctrl.view.dom.querySelector(".sj-media__empty")).not.toBeNull();
  });
});

describe("拖拽 / 粘贴图片", () => {
  function mountWith(onFiles: (files: File[]) => void) {
    const el = document.createElement("div");
    document.body.append(el);
    return new EditorController(el, { onPersist: async () => {}, onFiles }, emptyDoc());
  }

  const dt = (files: File[]) => ({ files, getData: () => "", setData: () => {} });

  it("drop 图片文件触发 onFiles", () => {
    const onFiles = vi.fn();
    const ctrl = mountWith(onFiles);
    const file = new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" });
    const ev = new Event("drop", { bubbles: true, cancelable: true });
    Object.assign(ev, { dataTransfer: dt([file]) });
    ctrl.view.dom.dispatchEvent(ev);
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0]?.[0]).toHaveLength(1);
    ctrl.destroy();
  });

  it("paste 图片文件触发 onFiles", () => {
    const onFiles = vi.fn();
    const ctrl = mountWith(onFiles);
    const file = new File([new Uint8Array([1])], "b.png", { type: "image/png" });
    const ev = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(ev, { clipboardData: dt([file]) });
    ctrl.view.dom.dispatchEvent(ev);
    expect(onFiles).toHaveBeenCalledTimes(1);
    ctrl.destroy();
  });

  it("非图片文件不触发 onFiles", () => {
    const onFiles = vi.fn();
    const ctrl = mountWith(onFiles);
    const file = new File([new Uint8Array([1])], "a.txt", { type: "text/plain" });
    const ev = new Event("drop", { bubbles: true, cancelable: true });
    Object.assign(ev, { dataTransfer: dt([file]) });
    ctrl.view.dom.dispatchEvent(ev);
    expect(onFiles).not.toHaveBeenCalled();
    ctrl.destroy();
  });
});

describe("内联可勾选清单（备忘录子任务）", () => {
  it("schema 含 task_list / task_item", () => {
    expect(N("task_list")).toBeTruthy();
    expect(N("task_item")).toBeTruthy();
  });

  it("toggleTaskList 把当前段落包成 task_list > task_item", () => {
    const { ctrl } = mount();
    ctrl.toggleTaskList();
    const doc = ctrl.view.state.doc;
    expect(doc.child(0).type.name).toBe("task_list");
    expect(doc.child(0).child(0).type.name).toBe("task_item");
    ctrl.destroy();
  });

  it("task_item 的 checked 属性 JSON 往返一致", () => {
    const json = {
      type: "doc",
      content: [
        {
          type: "task_list",
          content: [
            {
              type: "task_item",
              attrs: { checked: true },
              content: [{ type: "paragraph", content: [{ type: "text", text: "买牛奶" }] }],
            },
          ],
        },
      ],
    };
    const doc = docFromJson(JSON.stringify(json));
    const item = doc.child(0).child(0);
    expect(item.type.name).toBe("task_item");
    expect(item.attrs.checked).toBe(true);
    const round = JSON.parse(JSON.stringify(doc.toJSON()));
    expect(round.content[0].content[0].attrs.checked).toBe(true);
  });
});
