import { EditorState, Plugin, PluginKey, type Command } from "prosemirror-state";
import type { Node } from "prosemirror-model";
import { EditorView, type NodeView } from "prosemirror-view";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { baseKeymap, lift, setBlockType, toggleMark, wrapIn } from "prosemirror-commands";
import { wrapInList } from "prosemirror-schema-list";
import {
  emDash,
  ellipsis,
  inputRules,
  smartQuotes,
  textblockTypeInputRule,
  wrappingInputRule,
} from "prosemirror-inputrules";
import { sjSchema, N, M } from "./schema";
import { placeholderPlugin } from "./placeholder";
import { countWords, plainTextOf, snapshotOf, type EditorSnapshot } from "./serialize";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

export interface PersistInput extends EditorSnapshot {
  title: string;
}

/** 注入以支持确定性测试；默认用真实定时器。 */
export interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

const AUTOSAVE_DEBOUNCE = 800;
const DRAFT_MAXWAIT = 3000;
const PERIODIC_FLUSH = 30_000;
const MARK_NAMES = [
  "strong",
  "em",
  "underline",
  "strike",
  "highlight",
  "textColor",
  "code",
  "link",
];

export interface ControllerOptions {
  onPersist: (input: PersistInput) => Promise<void>;
  onDraft?: (input: PersistInput) => void | Promise<void>;
  getTitle?: () => string;
  /** 拖拽/粘贴进来的图片文件（交给上层导入并插入节点）。 */
  onFiles?: (files: File[]) => void;
  timers?: Timers;
}

export interface EditorSnapshotView {
  wordCount: number;
  empty: boolean;
  marks: string[];
  blockType: string;
  canUndo: boolean;
  canRedo: boolean;
  saveState: SaveState;
  composing: boolean;
  reading: boolean;
  hasTextSelection: boolean;
}

/**
 * ProseMirror 编辑器控制器（框架无关）。输入停止 800ms 自动保存；草稿最多每 3s 落盘；
 * 失焦 / 切后台 / 退出 flush；中文 IME composition 期间不触发保存与字数更新；撤销上限 200。
 */
export class EditorController {
  readonly view: EditorView;
  private readonly timers: Timers;
  private readonly opts: ControllerOptions;
  private readonly listeners = new Set<() => void>();

  private composing = false;
  private readingMode = false;
  private dirty = false;
  private saveInFlight = false;
  private saveQueued = false;
  private saveTimer: unknown = null;
  private draftTimer: unknown = null;
  private savedFadeTimer: unknown = null;
  private periodicTimer: unknown = null;
  private lastDraftJson = "";

  private saveState: SaveState = "idle";
  private wordCount = 0;

  private onBlur!: () => void;
  private onVisibility!: () => void;
  private onUnload!: () => void;

  constructor(el: HTMLElement, opts: ControllerOptions, initialDoc: Node) {
    this.opts = opts;
    this.timers = opts.timers ?? realTimers;

    this.view = new EditorView(el, {
      state: this.buildState(initialDoc),
      attributes: { class: "sj-pm", "aria-label": "日记正文" },
      nodeViews: {
        audio: mediaNodeView("audio", "音频"),
        video: mediaNodeView("video", "视频"),
      },
      dispatchTransaction: (tr) => this.view.updateState(this.view.state.apply(tr)),
    });

    this.refreshWordCount();
    this.startGuards();
  }

  private buildState(doc: Node): EditorState {
    return EditorState.create({ schema: sjSchema, doc, plugins: this.corePlugins() });
  }

  private corePlugins(): Plugin[] {
    const appPlugin = new Plugin({
      key: new PluginKey("purenote-editor"),
      props: {
        handleDOMEvents: {
          compositionstart: () => {
            this.composing = true;
            this.notify();
            return false;
          },
          compositionend: (view) => {
            this.composing = false;
            this.refreshWordCount();
            this.markDirty();
            this.notify();
            view.dispatch(view.state.tr.setMeta("composition-end", true));
            return false;
          },
          drop: (_view, event) => {
            const files = imageFiles((event as DragEvent).dataTransfer?.files);
            if (files.length) {
              this.opts.onFiles?.(files);
              return true; // 阻止默认，避免插入原始内容
            }
            return false;
          },
          paste: (_view, event) => {
            const files = imageFiles((event as ClipboardEvent).clipboardData?.files);
            if (files.length) {
              this.opts.onFiles?.(files);
              return true;
            }
            return false;
          },
        },
      },
      view: () => ({
        update: (view, prev) => {
          if (!prev.doc.eq(view.state.doc)) {
            this.refreshWordCount();
            this.markDirty();
          }
          this.notify();
        },
        destroy: () => this.teardown(),
      }),
    });

    return [
      history({ depth: 200, newGroupDelay: 500 }),
      placeholderPlugin("开始写点什么…"),
      keymap({ "Mod-z": undo, "Mod-Shift-z": redo, "Mod-y": redo }),
      keymap(buildShortcuts()),
      keymap(baseKeymap),
      inputRules({ rules: buildInputRules() }),
      appPlugin,
    ];
  }

  // ---------- 订阅 / 快照 ----------
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): EditorSnapshotView => this.snapshotView();

  private notify() {
    for (const fn of this.listeners) fn();
  }

  private snapshotView(): EditorSnapshotView {
    const { state } = this.view;
    const first = state.doc.firstChild;
    return {
      wordCount: this.wordCount,
      empty: state.doc.childCount <= 1 && (first?.content.size ?? 0) === 0,
      marks: this.activeMarks(),
      blockType: state.selection.$from.parent.type.name,
      canUndo: undo(state),
      canRedo: redo(state),
      saveState: this.saveState,
      composing: this.composing,
      reading: this.readingMode,
      hasTextSelection: !this.view.state.selection.empty,
    };
  }

  /** 选区矩形（视口坐标）；无文本选区返回 null。用于定位气泡工具条。 */
  selectionRect(): { top: number; left: number; bottom: number } | null {
    const { state } = this.view;
    if (state.selection.empty) return null;
    const from = this.view.coordsAtPos(state.selection.from);
    const to = this.view.coordsAtPos(state.selection.to);
    return {
      top: Math.min(from.top, to.top),
      bottom: Math.max(from.bottom, to.bottom),
      left: (from.left + to.left) / 2,
    };
  }

  private activeMarks(): string[] {
    const { state } = this.view;
    const { from, to, $from, empty } = state.selection;
    const names: string[] = [];
    for (const name of MARK_NAMES) {
      const type = sjSchema.marks[name];
      if (!type) continue;
      if (empty) {
        const marks = state.storedMarks ?? $from.marks();
        if (marks.some((m) => m.type === type)) names.push(name);
      } else {
        let found = false;
        state.doc.nodesBetween(from, to, (node) => {
          if (node.isText && node.marks.some((m) => m.type === type)) found = true;
        });
        if (found) names.push(name);
      }
    }
    return names;
  }

  // ---------- 保存 / 草稿 ----------
  private refreshWordCount() {
    if (this.composing) return;
    this.wordCount = countWords(plainTextOf(this.view.state.doc));
  }

  private markDirty() {
    if (this.composing) return;
    if (this.saveState !== "dirty" && this.saveState !== "saving") this.saveState = "dirty";
    this.dirty = true;
    this.armSave();
    this.armDraft();
  }

  private armSave() {
    if (this.saveTimer !== null) this.timers.clearTimeout(this.saveTimer);
    this.saveTimer = this.timers.setTimeout(() => {
      this.saveTimer = null;
      void this.runSave();
    }, AUTOSAVE_DEBOUNCE);
  }

  private armDraft() {
    if (this.draftTimer !== null) return;
    this.draftTimer = this.timers.setTimeout(() => {
      this.draftTimer = null;
      void this.runDraft();
      if (this.dirty) this.armDraft();
    }, DRAFT_MAXWAIT);
  }

  private async runSave(): Promise<void> {
    if (this.saveInFlight) {
      this.saveQueued = true;
      return;
    }
    this.saveInFlight = true;
    this.saveState = "saving";
    this.notify();
    try {
      const snap = snapshotOf(this.view.state.doc);
      await this.opts.onPersist({ ...snap, title: this.opts.getTitle?.() ?? "" });
      this.dirty = false;
      this.lastDraftJson = snap.bodyJson;
      this.saveState = "saved";
      this.notify();
      this.armSavedFade();
    } catch {
      this.saveState = "error";
      this.notify();
    } finally {
      this.saveInFlight = false;
    }
    if (this.saveQueued) {
      this.saveQueued = false;
      await this.runSave();
    }
  }

  private async runDraft(): Promise<void> {
    if (!this.opts.onDraft) return;
    const snap = snapshotOf(this.view.state.doc);
    if (snap.bodyJson === this.lastDraftJson) return;
    try {
      await this.opts.onDraft({ ...snap, title: this.opts.getTitle?.() ?? "" });
    } catch {
      /* 草稿失败静默，正式保存兜底 */
    }
  }

  private armSavedFade() {
    if (this.savedFadeTimer !== null) this.timers.clearTimeout(this.savedFadeTimer);
    this.savedFadeTimer = this.timers.setTimeout(() => {
      this.savedFadeTimer = null;
      if (this.saveState === "saved") {
        this.saveState = "idle";
        this.notify();
      }
    }, 1500);
  }

  private startGuards() {
    if (typeof window === "undefined") return;
    this.onBlur = () => void this.flushNow();
    this.onVisibility = () => {
      if (document.visibilityState === "hidden") void this.flushNow();
    };
    this.onUnload = () => this.flushSync();
    window.addEventListener("blur", this.onBlur);
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("beforeunload", this.onUnload);
    this.periodicTimer = this.timers.setTimeout(() => this.tick(), PERIODIC_FLUSH);
  }

  private tick() {
    if (this.dirty) void this.runSave();
    this.periodicTimer = this.timers.setTimeout(() => this.tick(), PERIODIC_FLUSH);
  }

  /** 立即保存（切换 / 关闭）。 */
  async flushNow(): Promise<void> {
    if (this.saveTimer !== null) {
      this.timers.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.dirty) await this.runSave();
  }

  private flushSync(): void {
    if (this.dirty && !this.saveInFlight) {
      this.saveInFlight = true;
      void this.opts
        .onPersist({ ...snapshotOf(this.view.state.doc), title: this.opts.getTitle?.() ?? "" })
        .finally(() => {
          this.saveInFlight = false;
        });
    }
  }

  private teardown() {
    for (const t of [this.saveTimer, this.draftTimer, this.savedFadeTimer, this.periodicTimer]) {
      if (t !== null) this.timers.clearTimeout(t);
    }
    this.saveTimer = this.draftTimer = this.savedFadeTimer = this.periodicTimer = null;
    if (typeof window !== "undefined") {
      window.removeEventListener("blur", this.onBlur);
      document.removeEventListener("visibilitychange", this.onVisibility);
      window.removeEventListener("beforeunload", this.onUnload);
    }
  }

  destroy(): void {
    this.teardown();
    this.view.destroy();
  }

  /** 载入新文档（切换日记时调用），重置为未修改并重建插件栈。 */
  loadDoc(doc: Node): void {
    this.view.updateState(this.buildState(doc));
    this.dirty = false;
    this.saveState = "idle";
    this.lastDraftJson = "";
    this.refreshWordCount();
    this.notify();
  }

  setReading(on: boolean): void {
    this.readingMode = on;
    this.view.setProps({ editable: () => !on });
    this.notify();
  }

  /** 外部改动（如标题）触发一次保存调度。 */
  touch(): void {
    this.markDirty();
    this.notify();
  }

  // ---------- 命令动作 ----------
  private run(cmd: Command): void {
    cmd(this.view.state, this.view.dispatch, this.view);
    this.view.focus();
  }

  toggleMark(name: string): void {
    this.run(toggleMark(M(name)));
  }
  setParagraph(): void {
    this.run(setBlockType(N("paragraph")));
  }
  setHeading(level: number): void {
    if (level <= 0) this.setParagraph();
    else this.run(setBlockType(N("heading"), { level }));
  }
  toggleBlockquote(): void {
    if (this.inNode("blockquote")) this.run(lift);
    else this.run(wrapIn(N("blockquote")));
  }
  toggleList(ordered: boolean): void {
    const type = N(ordered ? "ordered_list" : "bullet_list");
    if (this.inNode(type.name)) this.run(lift);
    else this.run(wrapInList(type));
  }
  toggleCode(): void {
    if (this.view.state.selection.$from.parent.type === sjSchema.nodes.code_block) {
      this.setParagraph();
    } else {
      this.run(setBlockType(N("code_block")));
    }
  }
  insertHr(): void {
    this.run((s, d) => {
      d?.(s.tr.replaceSelectionWith(N("horizontal_rule").create()).scrollIntoView());
      return true;
    });
  }
  insertMedia(kind: "image" | "audio" | "video", attrs: Record<string, unknown>): void {
    this.run((s, d) => {
      d?.(s.tr.replaceSelectionWith(N(kind).create(attrs)).scrollIntoView());
      return true;
    });
  }
  setLink(href: string): void {
    this.run(toggleMark(M("link"), { href }));
  }
  removeLink(): void {
    this.run(toggleMark(M("link")));
  }
  /** F13：清除选区内的所有行内标记（保留文本与块结构）。 */
  clearMarks(): void {
    this.run((s, d) => {
      const { from, to } = s.selection;
      if (from === to) return false;
      d?.(s.tr.removeMark(from, to, null).scrollIntoView());
      return true;
    });
  }
  /** F13：为选区应用/取消文字颜色（低饱和预设）。 */
  toggleColor(color: string): void {
    this.run(toggleMark(M("textColor"), { color }));
  }
  doUndo(): void {
    this.run(undo);
  }
  doRedo(): void {
    this.run(redo);
  }

  private inNode(name: string): boolean {
    const { $from } = this.view.state.selection;
    for (let d = $from.depth; d > 0; d--) {
      if ($from.node(d).type.name === name) return true;
    }
    return false;
  }
}

function buildShortcuts() {
  return {
    "Mod-b": toggleMark(M("strong")),
    "Mod-i": toggleMark(M("em")),
    "Mod-u": toggleMark(M("underline")),
  };
}

/** 从 FileList 中筛出图片文件。 */
function imageFiles(files?: FileList | null): File[] {
  if (!files) return [];
  return Array.from(files).filter((f) => f.type.startsWith("image/"));
}

/**
 * 音频/视频 NodeView：渲染真实的 <audio>/<video controls>，可播放、视频可全屏。
 * 源用节点 `src` 属性（插入时由 convertFileSrc 生成的 asset URL）。NodeView 让媒体元素在
 * 事务更新间持久存在（避免每次重渲染打断播放）；控件内事件不回传给 ProseMirror。
 */
function mediaNodeView(tag: "audio" | "video", label: string) {
  return (node: Node): NodeView => {
    const dom = document.createElement("div");
    dom.className = `sj-media sj-media--${tag}`;
    dom.setAttribute("data-node", tag);
    const renderSrc = (src: string) => {
      dom.textContent = "";
      if (!src) {
        const span = document.createElement("span");
        span.className = "sj-media__empty";
        span.textContent = `（未选择${label}文件）`;
        dom.append(span);
        return;
      }
      const el = document.createElement(tag) as HTMLMediaElement;
      el.setAttribute("controls", "");
      el.setAttribute("preload", "metadata");
      if (tag === "video") el.setAttribute("playsinline", "");
      el.setAttribute("src", src);
      dom.append(el);
    };
    renderSrc((node.attrs.src as string) || "");
    return {
      dom,
      stopEvent: (event) => dom.contains(event.target as globalThis.Node),
      ignoreMutation: () => true,
      selectNode: () => dom.classList.add("sj-media--selected"),
      deselectNode: () => dom.classList.remove("sj-media--selected"),
      update: (nd) => {
        const next = (nd.attrs.src as string) || "";
        const cur = dom.querySelector(tag)?.getAttribute("src") || "";
        if (next !== cur) renderSrc(next);
        return true;
      },
      destroy: () => {},
    };
  };
}

function buildInputRules() {
  return [
    ...smartQuotes,
    ellipsis,
    emDash,
    textblockTypeInputRule(/^(#{1,3})\s$/, N("heading"), (m) => ({ level: (m[1] ?? "").length })),
    wrappingInputRule(/^\s*>\s$/, N("blockquote")),
  ];
}
