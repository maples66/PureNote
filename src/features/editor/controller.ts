import { EditorState, Plugin, PluginKey, TextSelection, type Command } from "prosemirror-state";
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
        audio: audioNodeView,
        video: videoNodeView,
        image: imageNodeView,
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
            const files = mediaFiles((event as DragEvent).dataTransfer?.files);
            if (files.length) {
              this.opts.onFiles?.(files);
              return true; // 阻止默认，避免插入原始内容
            }
            return false;
          },
          paste: (_view, event) => {
            const files = mediaFiles((event as ClipboardEvent).clipboardData?.files);
            if (files.length) {
              this.opts.onFiles?.(files);
              return true;
            }
            return false;
          },
        },
      },
      // #1：文档末尾若为媒体等叶子块，补一个空段落，保证光标可定位到媒体下方继续编辑。
      appendTransaction: (_trs, _old, state) => {
        const last = state.doc.lastChild;
        if (last && !last.isTextblock) {
          return state.tr.insert(state.doc.content.size, N("paragraph").create());
        }
        return null;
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
      // #3：仅「文本选区」才算 hasTextSelection；节点选区（图片/媒体，带 .node）不触发气泡。
      // 用鸭子类型而非 instanceof，避免打包器重复实例导致 instanceof 失效。
      hasTextSelection: !state.selection.empty && !("node" in state.selection),
    };
  }

  /** 选区矩形（视口坐标）；无文本选区返回 null。用于定位气泡工具条。 */
  selectionRect(): { top: number; left: number; bottom: number } | null {
    const { state } = this.view;
    if (state.selection.empty || "node" in state.selection) return null;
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
      const tr = s.tr.replaceSelectionWith(N(kind).create(attrs));
      // #1：媒体后补一个空段落并把光标定位进去，方便在媒体下方继续编辑（避免光标只能停在媒体前）。
      const afterPos = tr.selection.to;
      const next = tr.doc.nodeAt(afterPos);
      if (!next || !next.isTextblock) tr.insert(afterPos, N("paragraph").create());
      const $p = tr.doc.resolve(afterPos + 1);
      tr.setSelection(TextSelection.near($p));
      d?.(tr.scrollIntoView());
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

/** 从 FileList 中筛出受支持的媒体文件（图片 / 音频 / 视频）。 */
function mediaFiles(files?: FileList | null): File[] {
  if (!files) return [];
  return Array.from(files).filter(
    (f) =>
      f.type.startsWith("image/") || f.type.startsWith("audio/") || f.type.startsWith("video/"),
  );
}

/**
 * 音频 NodeView：自定义播放模板（播放/暂停 + 可拖拽进度条 + 时间），不使用浏览器原生
 * `<audio controls>`（其三点菜单会暴露下载/倍速等，观感差）。含右上角删除按钮。
 * 隐藏的 `<audio>` 元素负责解码与播放；NodeView 让它在事务间持久存在，避免打断播放。
 */
function audioNodeView(node: Node, view: EditorView, getPos: () => number | undefined): NodeView {
  const dom = document.createElement("div");
  dom.className = "sj-audio";
  dom.setAttribute("data-node", "audio");

  const audio = document.createElement("audio");
  audio.preload = "metadata";

  const play = document.createElement("button");
  play.type = "button";
  play.className = "sj-audio__play";
  play.setAttribute("aria-label", "播放");
  play.textContent = "▶";

  const track = document.createElement("div");
  track.className = "sj-audio__track";
  track.setAttribute("role", "slider");
  track.setAttribute("aria-label", "播放进度");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  track.setAttribute("aria-valuenow", "0");
  const fill = document.createElement("div");
  fill.className = "sj-audio__fill";
  track.append(fill);

  const time = document.createElement("span");
  time.className = "sj-audio__time";
  time.textContent = "0:00 / 0:00";

  const del = document.createElement("button");
  del.type = "button";
  del.className = "sj-image__del";
  del.setAttribute("aria-label", "删除音频");
  del.title = "删除音频";
  del.textContent = "×";

  let placeholder: HTMLElement | null = null;

  const fmt = (s: number) => {
    if (!Number.isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60);
    const ss = Math.floor(s % 60);
    return `${m}:${ss.toString().padStart(2, "0")}`;
  };
  const sync = () => {
    const d = audio.duration || 0;
    const c = audio.currentTime || 0;
    const pct = d ? (c / d) * 100 : 0;
    fill.style.width = `${pct}%`;
    track.setAttribute("aria-valuenow", String(Math.round(pct)));
    time.textContent = `${fmt(c)} / ${fmt(d)}`;
  };

  const setSrc = (src: string) => {
    if (!src) {
      if (!placeholder) {
        placeholder = document.createElement("span");
        placeholder.className = "sj-media__empty";
        placeholder.textContent = "（未选择音频文件）";
      }
      play.style.display = "none";
      track.style.display = "none";
      time.style.display = "none";
      if (!placeholder.parentNode) dom.insertBefore(placeholder, del);
      audio.removeAttribute("src");
      return;
    }
    if (placeholder) {
      placeholder.remove();
      placeholder = null;
    }
    play.style.display = "";
    track.style.display = "";
    time.style.display = "";
    audio.setAttribute("src", src);
  };

  dom.append(audio, play, track, time, del);
  setSrc((node.attrs.src as string) || "");

  play.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (audio.paused) void audio.play().catch(() => undefined);
    else audio.pause();
  });
  audio.addEventListener("play", () => {
    play.textContent = "⏸";
    play.setAttribute("aria-label", "暂停");
  });
  audio.addEventListener("pause", () => {
    play.textContent = "▶";
    play.setAttribute("aria-label", "播放");
  });
  audio.addEventListener("ended", () => {
    play.textContent = "▶";
    play.setAttribute("aria-label", "播放");
  });
  audio.addEventListener("timeupdate", sync);
  audio.addEventListener("loadedmetadata", sync);

  const seekAt = (clientX: number) => {
    const rect = track.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const d = audio.duration || 0;
    if (d) {
      audio.currentTime = ratio * d;
      sync();
    }
  };
  track.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    seekAt(e.clientX);
    const move = (ev: PointerEvent) => seekAt(ev.clientX);
    const up = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  });

  const onDelete = () => {
    const pos = getPos();
    if (pos == null) return;
    const nd = view.state.doc.nodeAt(pos);
    if (!nd) return;
    view.dispatch(view.state.tr.delete(pos, pos + nd.nodeSize));
  };
  del.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onDelete();
  });

  return {
    dom,
    stopEvent: (event) => {
      const t = event.target as globalThis.Node;
      return play.contains(t) || track.contains(t) || del.contains(t) || t === audio;
    },
    ignoreMutation: () => true,
    selectNode: () => dom.classList.add("sj-audio--selected"),
    deselectNode: () => dom.classList.remove("sj-audio--selected"),
    update: (nd) => {
      setSrc((nd.attrs.src as string) || "");
      return true;
    },
    destroy: () => {
      audio.pause();
    },
  };
}

/**
 * 图片 NodeView：#3 单击图片不弹文本气泡（节点选区，见 hasTextSelection）；
 * 右下角拖拽按水平位移改宽度、高度 auto 锁定纵横比；右上角删除按钮移除图片。
 * 宽度持久化到节点 attrs.width，导出/重开保持。
 */
function imageNodeView(node: Node, view: EditorView, getPos: () => number | undefined): NodeView {
  const dom = document.createElement("div");
  dom.className = "sj-image";
  dom.setAttribute("data-node", "image");

  const img = document.createElement("img");
  img.draggable = false;
  img.setAttribute("src", (node.attrs.src as string) || "");
  img.setAttribute("alt", (node.attrs.alt as string) || "");

  const del = document.createElement("button");
  del.type = "button";
  del.className = "sj-image__del";
  del.setAttribute("aria-label", "删除图片");
  del.title = "删除图片";
  del.textContent = "×";

  const handle = document.createElement("span");
  handle.className = "sj-image__handle";
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-label", "拖拽调整图片大小");

  dom.append(img, del, handle);

  const applyWidth = (px: number | null) => {
    img.style.width = px == null ? "" : `${Math.round(px)}px`;
  };
  applyWidth(typeof node.attrs.width === "number" ? (node.attrs.width as number) : null);

  const onPointerDown = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = img.getBoundingClientRect().width;
    const maxW = Math.max(startW, (view.dom.clientWidth || startW) - 4);
    const move = (ev: PointerEvent) => {
      const w = Math.max(48, Math.min(maxW, startW + (ev.clientX - startX)));
      applyWidth(w);
    };
    const up = (ev: PointerEvent) => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      const pos = getPos();
      if (pos == null) return;
      const nd = view.state.doc.nodeAt(pos);
      if (!nd) return;
      const w = Math.max(48, Math.min(maxW, startW + (ev.clientX - startX)));
      view.dispatch(
        view.state.tr.setNodeMarkup(pos, undefined, { ...nd.attrs, width: Math.round(w) }),
      );
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  };
  handle.addEventListener("pointerdown", onPointerDown);

  const onDelete = () => {
    const pos = getPos();
    if (pos == null) return;
    const nd = view.state.doc.nodeAt(pos);
    if (!nd) return;
    view.dispatch(view.state.tr.delete(pos, pos + nd.nodeSize));
  };
  del.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onDelete();
  });

  let current = node;
  return {
    dom,
    // 仅拦截拖拽/删除控件上的事件；图片本体点击交给 ProseMirror 形成节点选区。
    stopEvent: (event) => handle.contains(event.target as globalThis.Node),
    ignoreMutation: () => true,
    selectNode: () => dom.classList.add("sj-image--selected"),
    deselectNode: () => dom.classList.remove("sj-image--selected"),
    update: (nd) => {
      if (nd.attrs.src !== current.attrs.src)
        img.setAttribute("src", (nd.attrs.src as string) || "");
      if (nd.attrs.alt !== current.attrs.alt)
        img.setAttribute("alt", (nd.attrs.alt as string) || "");
      applyWidth(typeof nd.attrs.width === "number" ? (nd.attrs.width as number) : null);
      current = nd;
      return true;
    },
    destroy: () => {
      handle.removeEventListener("pointerdown", onPointerDown);
    },
  };
}

/**
 * 视频 NodeView：#2 在可播放的 <video> 基础上，增加右下角等比拖拽缩放与右上角删除按钮，
 * 与图片一致；宽度持久化到 attrs.width。原生控制条仍可用（仅拦截拖拽/删除控件的事件）。
 */
function videoNodeView(node: Node, view: EditorView, getPos: () => number | undefined): NodeView {
  const dom = document.createElement("div");
  dom.className = "sj-video";
  dom.setAttribute("data-node", "video");

  const del = document.createElement("button");
  del.type = "button";
  del.className = "sj-image__del";
  del.setAttribute("aria-label", "删除视频");
  del.title = "删除视频";
  del.textContent = "×";

  const handle = document.createElement("span");
  handle.className = "sj-image__handle";
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-label", "拖拽调整视频大小");

  let video: HTMLVideoElement | null = null;
  let placeholder: HTMLElement | null = null;

  // 无 src 时渲染占位（不创建 <video>），与音频一致；有 src 时渲染可播放视频。
  const render = (nd: Node) => {
    const src = (nd.attrs.src as string) || "";
    if (!src) {
      if (video) {
        video.remove();
        video = null;
      }
      if (!placeholder) {
        placeholder = document.createElement("span");
        placeholder.className = "sj-media__empty";
        placeholder.textContent = "（未选择视频文件）";
        dom.insertBefore(placeholder, del);
      }
      return;
    }
    if (placeholder) {
      placeholder.remove();
      placeholder = null;
    }
    if (!video) {
      video = document.createElement("video");
      video.setAttribute("controls", "");
      video.setAttribute("preload", "metadata");
      video.setAttribute("playsinline", "");
      dom.insertBefore(video, del);
    }
    video.setAttribute("src", src);
    if (nd.attrs.poster) video.setAttribute("poster", nd.attrs.poster as string);
    const w = nd.attrs.width;
    video.style.width = typeof w === "number" ? `${Math.round(w)}px` : "";
  };

  dom.append(del, handle);
  render(node);

  const onPointerDown = (e: PointerEvent) => {
    const v = video;
    if (!v) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = v.getBoundingClientRect().width;
    const maxW = Math.max(startW, (view.dom.clientWidth || startW) - 4);
    const move = (ev: PointerEvent) => {
      const w = Math.max(80, Math.min(maxW, startW + (ev.clientX - startX)));
      if (video) video.style.width = `${Math.round(w)}px`;
    };
    const up = (ev: PointerEvent) => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      const pos = getPos();
      if (pos == null) return;
      const nd = view.state.doc.nodeAt(pos);
      if (!nd) return;
      const w = Math.max(80, Math.min(maxW, startW + (ev.clientX - startX)));
      view.dispatch(
        view.state.tr.setNodeMarkup(pos, undefined, { ...nd.attrs, width: Math.round(w) }),
      );
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  };
  handle.addEventListener("pointerdown", onPointerDown);

  const onDelete = () => {
    const pos = getPos();
    if (pos == null) return;
    const nd = view.state.doc.nodeAt(pos);
    if (!nd) return;
    view.dispatch(view.state.tr.delete(pos, pos + nd.nodeSize));
  };
  del.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onDelete();
  });

  return {
    dom,
    stopEvent: (event) =>
      handle.contains(event.target as globalThis.Node) ||
      del.contains(event.target as globalThis.Node),
    ignoreMutation: () => true,
    selectNode: () => dom.classList.add("sj-video--selected"),
    deselectNode: () => dom.classList.remove("sj-video--selected"),
    update: (nd) => {
      render(nd);
      return true;
    },
    destroy: () => {
      handle.removeEventListener("pointerdown", onPointerDown);
    },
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
