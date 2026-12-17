import {
  EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type Command,
} from "prosemirror-state";
import type { Node } from "prosemirror-model";
import { EditorView, type NodeView } from "prosemirror-view";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { baseKeymap, lift, setBlockType, toggleMark, wrapIn } from "prosemirror-commands";
import { wrapInList, splitListItem, liftListItem } from "prosemirror-schema-list";
import {
  emDash,
  ellipsis,
  inputRules,
  smartQuotes,
  textblockTypeInputRule,
  wrappingInputRule,
} from "prosemirror-inputrules";
import { iconMarkup } from "../../components/icons";
import { sjSchema, N, M } from "./schema";
import { placeholderPlugin } from "./placeholder";
import { countWords, plainTextOf, snapshotOf, type EditorSnapshot } from "./serialize";
import { cachedWaveform, decodeWaveform, fallbackWaveform, WAVEFORM_BARS } from "./waveform";
import { isMobileUI } from "../../platform";
import { callCommand, isTauri } from "../../ipc/client";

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
  /** 手动保存模式（移动端）：关闭防抖/失焦/定时的自动保存，仅靠显式保存与卸载兜底。 */
  manualSave?: boolean;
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
  /** 当前标题（供页面级题记显隐判断；title 变化会经 touch→notify 重新推送）。 */
  title?: string;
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
        task_item: taskItemNodeView,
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
      title: this.opts.getTitle?.() ?? "",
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
    if (this.opts.manualSave) {
      this.notify();
    } else {
      this.armSave();
    }
    this.armDraft();
  }

  private armSave() {
    if (this.opts.manualSave) return;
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

  private startGuards() {
    if (typeof window === "undefined") return;
    this.onBlur = () => {
      if (!this.opts.manualSave) void this.flushNow();
    };
    this.onVisibility = () => {
      if (document.visibilityState === "hidden") void this.flushNow();
    };
    this.onUnload = () => this.flushSync();
    window.addEventListener("blur", this.onBlur);
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("beforeunload", this.onUnload);
    if (!this.opts.manualSave) {
      this.periodicTimer = this.timers.setTimeout(() => this.tick(), PERIODIC_FLUSH);
    }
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
    // 卸载兜底：仍有未保存改动时同步触发一次保存，避免切页/切 Tab 丢失刚导入的媒体或编辑。
    if (this.dirty && !this.saveInFlight) void this.runSave();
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
  /** 切换“可勾选清单”（备忘录子任务）。 */
  toggleTaskList(): void {
    if (this.inNode("task_item")) this.run(liftListItem(N("task_item")));
    else if (this.inNode("task_list")) this.run(lift);
    else this.run(wrapInList(N("task_list")));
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
      const { $from, empty } = s.selection;
      const node = N(kind).create(attrs);
      let tr;
      if (empty && $from.depth > 0 && $from.parent && $from.parent.content.size === 0) {
        // 当前是空段落：整块替换为「媒体 + 一个空段落」，避免留下前后各一个空段落（图后多余空白）。
        const start = $from.before($from.depth);
        const end = $from.after($from.depth);
        tr = s.tr.replaceWith(start, end, [node, N("paragraph").create()]);
        const $p = tr.doc.resolve(Math.min(start + node.nodeSize + 1, tr.doc.content.size));
        tr.setSelection(TextSelection.near($p));
      } else {
        tr = s.tr.replaceSelectionWith(node);
        const afterPos = tr.selection.to;
        const next = tr.doc.nodeAt(afterPos);
        if (!next || !next.isTextblock) tr.insert(afterPos, N("paragraph").create());
        const $p = tr.doc.resolve(afterPos + 1);
        tr.setSelection(TextSelection.near($p));
      }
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
  /** 当前选中的纯文本（无选区返回空串）。 */
  selectionText(): string {
    const { from, to, empty } = this.view.state.selection;
    return empty ? "" : this.view.state.doc.textBetween(from, to, " ");
  }
  /** 选区里的第一个链接地址（无则空串），用于链接对话框回填。 */
  currentLink(): string {
    const { from, to, empty, $from } = this.view.state.selection;
    const found = (empty ? $from.marks() : (this.view.state.doc.nodeAt(from)?.marks ?? [])).find(
      (m) => m.type === M("link"),
    );
    if (found) return String(found.attrs.href ?? "");
    let href = "";
    this.view.state.doc.nodesBetween(from, to, (n) => {
      const m = n.marks.find((x) => x.type === M("link"));
      if (m) href = String(m.attrs.href ?? "");
    });
    return href;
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
    // 清单内回车：拆出新的可勾选项；空项回车退出清单回到普通段落。
    Enter: ((state, dispatch, view) => {
      const { $from, empty } = state.selection;
      if (!empty || $from.parent.type.name !== "paragraph") return false;
      // 光标在 task_item 的直接子段落中（task_item 可能含历史遗留的多段落，仅拦截首层）。
      let itemDepth = -1;
      for (let d = $from.depth - 1; d > 0; d--) {
        if ($from.node(d).type.name === "task_item") {
          itemDepth = d;
          break;
        }
      }
      if (itemDepth < 0 || $from.depth !== itemDepth + 1) return false;
      const item = $from.node(itemDepth);
      if (item.childCount === 1 && $from.parent.content.size === 0) {
        return liftListItem(N("task_item"))(state, dispatch, view);
      }
      return splitListItem(N("task_item"))(state, dispatch, view);
    }) satisfies Command,
    // Tab：在正文插入四个空格缩进（不再跳到侧栏导航）。
    Tab: ((state, dispatch) => {
      dispatch?.(state.tr.insertText("    ").scrollIntoView());
      return true;
    }) satisfies Command,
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
 * 音频 NodeView：富播放卡片（封面 / 标题 / 作者 / 波形 / ±15s / 倍速 / 音量 / 全屏）。
 * 使用隐藏的 `<audio>` 负责解码与播放；标题、作者、封面直接写回节点 attrs，随正文一起保存。
 */
function audioNodeView(node: Node, view: EditorView, getPos: () => number | undefined): NodeView {
  const dom = document.createElement("div");
  dom.className = "sj-ac";
  dom.setAttribute("data-node", "audio");

  const audio = document.createElement("audio");
  audio.preload = "metadata";

  const makeIcon = (name: string, size: number): HTMLSpanElement => {
    const span = document.createElement("span");
    span.className = "sj-ac__icon";
    span.style.width = `${size}px`;
    span.style.height = `${size}px`;
    span.innerHTML = iconMarkup(name) ?? "";
    return span;
  };
  const setIcon = (el: HTMLElement, name: string) => {
    el.innerHTML = iconMarkup(name) ?? "";
  };

  // ---------- 封面 ----------
  const cover = document.createElement("div");
  cover.className = "sj-ac__cover";
  const art = document.createElement("div");
  art.className = "sj-ac__art";
  art.innerHTML =
    '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
    '<defs><mask id="sjAcMoon"><rect width="100" height="100" fill="#fff"/>' +
    '<circle cx="69.4" cy="24.6" r="6.6" fill="#000"/></mask></defs>' +
    '<circle cx="65.4" cy="23" r="6.6" fill="#f7e8c8" opacity=".95" mask="url(#sjAcMoon)"/>' +
    '<path d="M0 65 Q 12 57 24 61 T 44 61 T 62 67 T 80 63 T 100 67 V100 H0Z" fill="currentColor" opacity=".26"/>' +
    '<path d="M0 74 Q 16 66 31 73 T 56 71 T 76 78 T 100 74 V100 H0Z" fill="currentColor" opacity=".4"/>' +
    '<path d="M0 86 Q 20 78 41 85 T 70 83 T 100 88 V100 H0Z" fill="currentColor" opacity=".55"/>' +
    '<g fill="none" stroke="currentColor" stroke-width="0.7" opacity=".4">' +
    '<path d="M18 84v-8M16 88l2-4 2 4M82 82v-10M79 86l3-4 3 4M30 90v-6"/>' +
    "</g></svg>";
  const coverImg = document.createElement("img");
  coverImg.className = "sj-ac__coverimg";
  coverImg.alt = "";
  coverImg.draggable = false;
  coverImg.addEventListener("error", () => cover.classList.remove("has-img"));
  const coverBtn = document.createElement("button");
  coverBtn.type = "button";
  coverBtn.className = "sj-ac__coverbtn";
  coverBtn.textContent = "换封面";
  coverBtn.setAttribute("aria-label", "更换音频封面");
  const coverFile = document.createElement("input");
  coverFile.type = "file";
  coverFile.accept = "image/*";
  coverFile.style.display = "none";
  cover.append(art, coverImg, coverBtn, coverFile);

  // ---------- 标题 / 作者 / 元信息 ----------
  const body = document.createElement("div");
  body.className = "sj-ac__body";
  const head = document.createElement("div");
  head.className = "sj-ac__head";
  const titles = document.createElement("div");
  titles.className = "sj-ac__titles";
  const titleInput = document.createElement("input");
  titleInput.className = "sj-ac__title";
  titleInput.placeholder = "未命名音频";
  titleInput.setAttribute("aria-label", "音频标题");
  const artistInput = document.createElement("input");
  artistInput.className = "sj-ac__artist";
  artistInput.placeholder = "作者 / 节目";
  artistInput.setAttribute("aria-label", "音频作者");
  titles.append(titleInput, artistInput);

  const meta = document.createElement("div");
  meta.className = "sj-ac__meta";
  const durationEl = document.createElement("span");
  durationEl.className = "sj-ac__duration";
  durationEl.textContent = "--:--";
  const speedWrap = document.createElement("span");
  speedWrap.className = "sj-ac__speed";
  const speed = document.createElement("select");
  speed.setAttribute("aria-label", "播放速度");
  speed.title = "播放速度";
  for (const r of ["0.75", "1", "1.25", "1.5", "2"]) {
    const opt = document.createElement("option");
    opt.value = r;
    opt.textContent = `${Number(r).toFixed(1)}×`;
    if (r === "1") opt.selected = true;
    speed.append(opt);
  }
  speedWrap.append(speed);
  meta.append(durationEl, speedWrap);
  head.append(titles, meta);

  // ---------- 波形 ----------
  const wave = document.createElement("div");
  wave.className = "sj-ac__wave";
  wave.setAttribute("role", "slider");
  wave.setAttribute("aria-label", "播放进度");
  wave.setAttribute("aria-valuemin", "0");
  wave.setAttribute("aria-valuemax", "100");
  wave.setAttribute("aria-valuenow", "0");
  wave.tabIndex = 0;
  const bars: HTMLSpanElement[] = [];
  for (let i = 0; i < WAVEFORM_BARS; i++) {
    const bar = document.createElement("span");
    bar.className = "sj-ac__bar";
    wave.append(bar);
    bars.push(bar);
  }

  // ---------- 细进度条 ----------
  const prog = document.createElement("div");
  prog.className = "sj-ac__prog";
  const curEl = document.createElement("span");
  curEl.className = "sj-ac__cur";
  curEl.textContent = "0:00";
  const track = document.createElement("div");
  track.className = "sj-ac__track";
  track.setAttribute("role", "slider");
  track.setAttribute("aria-label", "播放进度");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", "100");
  track.setAttribute("aria-valuenow", "0");
  track.tabIndex = 0;
  const fill = document.createElement("div");
  fill.className = "sj-ac__fill";
  const thumb = document.createElement("span");
  thumb.className = "sj-ac__thumb";
  track.append(fill, thumb);
  prog.append(curEl, track);

  // ---------- 控制条 ----------
  const ctrls = document.createElement("div");
  ctrls.className = "sj-ac__ctrls";
  const center = document.createElement("div");
  center.className = "sj-ac__center";
  const backBtn = document.createElement("button");
  backBtn.type = "button";
  backBtn.className = "sj-ac__skip";
  backBtn.setAttribute("aria-label", "后退 15 秒");
  backBtn.append(makeIcon("skip-back-15", 30));
  const playBtn = document.createElement("button");
  playBtn.type = "button";
  playBtn.className = "sj-ac__play";
  playBtn.setAttribute("aria-label", "播放");
  const playIcon = makeIcon("play", 26);
  playIcon.classList.add("sj-ac__playicon");
  playBtn.append(playIcon);
  const fwdBtn = document.createElement("button");
  fwdBtn.type = "button";
  fwdBtn.className = "sj-ac__skip";
  fwdBtn.setAttribute("aria-label", "前进 15 秒");
  fwdBtn.append(makeIcon("skip-forward-15", 30));
  center.append(backBtn, playBtn, fwdBtn);

  const right = document.createElement("div");
  right.className = "sj-ac__right";
  const muteBtn = document.createElement("button");
  muteBtn.type = "button";
  muteBtn.className = "sj-ac__mini";
  muteBtn.setAttribute("aria-label", "静音");
  const volIcon = makeIcon("volume-2", 20);
  muteBtn.append(volIcon);
  const volume = document.createElement("input");
  volume.type = "range";
  volume.min = "0";
  volume.max = "1";
  volume.step = "0.01";
  volume.value = "0.8";
  volume.className = "sj-ac__volume";
  volume.setAttribute("aria-label", "音量");
  const fullBtn = document.createElement("button");
  fullBtn.type = "button";
  fullBtn.className = "sj-ac__mini";
  fullBtn.setAttribute("aria-label", "全屏播放");
  fullBtn.title = "全屏播放";
  const fullIcon = makeIcon("maximize", 20);
  fullBtn.append(fullIcon);
  right.append(muteBtn, volume, fullBtn);
  ctrls.append(center, right);
  body.append(head, wave, prog, ctrls);

  const del = document.createElement("button");
  del.type = "button";
  del.className = "sj-ac__del";
  del.setAttribute("aria-label", "删除音频");
  del.title = "删除音频";
  del.textContent = "×";

  dom.append(audio, cover, body, del);

  // 手动宽度调整手柄 + 依据卡片宽度自动切换显示模式（full/medium/compact/mini）。
  const handle = document.createElement("span");
  handle.className = "sj-ac__handle";
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-label", "拖拽调整音频卡片宽度");
  dom.append(handle);

  const applyWidth = (px: number | null) => {
    dom.style.width = typeof px === "number" ? `${Math.round(px)}px` : "";
  };
  const pickMode = () => {
    const w = dom.clientWidth;
    dom.dataset.mode = w >= 520 ? "full" : w >= 380 ? "medium" : w >= 260 ? "compact" : "mini";
  };
  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => pickMode()) : null;
  ro?.observe(dom);

  const onHandleDown = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = dom.getBoundingClientRect().width;
    const parentW = dom.parentElement?.clientWidth || startW;
    const clamp = (x: number) => Math.max(220, Math.min(parentW, x));
    const move = (ev: PointerEvent) => {
      applyWidth(clamp(startW + (ev.clientX - startX)));
      pickMode();
    };
    const up = (ev: PointerEvent) => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      setAttr({ width: Math.round(clamp(startW + (ev.clientX - startX))) });
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  };
  handle.addEventListener("pointerdown", onHandleDown);

  // 卡片内的输入/选择/滑块自行处理键盘；阻止事件冒泡到 ProseMirror，
  // 否则在标题里按 Enter/Backspace 会被编辑器当成正文编辑。
  dom.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (t?.closest("input, select, button, .sj-ac__wave, .sj-ac__track")) {
      e.stopPropagation();
    }
  });

  // ---------- 状态 / 工具 ----------
  const fmt = (s: number) => {
    if (!Number.isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60);
    return `${m}:${Math.floor(s % 60)
      .toString()
      .padStart(2, "0")}`;
  };
  const attrsNow = (): Record<string, unknown> | null => {
    const pos = getPos();
    if (pos == null) return null;
    const n = view.state.doc.nodeAt(pos);
    return n && n.type.name === "audio" ? (n.attrs as Record<string, unknown>) : null;
  };
  const setAttr = (patch: Record<string, unknown>) => {
    const pos = getPos();
    if (pos == null) return;
    const n = view.state.doc.nodeAt(pos);
    if (!n) return;
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...n.attrs, ...patch }));
  };
  const getDuration = () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
    const ms = attrsNow()?.durationMs;
    return typeof ms === "number" && ms > 0 ? ms / 1000 : 0;
  };

  let lastCut = -1;
  const paintWave = () => {
    const d = getDuration();
    const ratio = d ? Math.min(1, (audio.currentTime || 0) / d) : 0;
    const cut = Math.round(ratio * WAVEFORM_BARS);
    if (cut !== lastCut) {
      for (let i = 0; i < bars.length; i++) bars[i]?.classList.toggle("is-on", i < cut);
      lastCut = cut;
    }
  };
  const applyWave = (data: number[]) => {
    for (let i = 0; i < bars.length; i++) {
      const v = data[i] ?? 0.2;
      const bar = bars[i];
      if (bar) bar.style.height = `${Math.max(6, Math.round(v * 100))}%`;
    }
    lastCut = -1;
    paintWave();
  };
  const paintProgress = () => {
    const d = getDuration();
    const c = audio.currentTime || 0;
    const pct = d ? Math.min(100, (c / d) * 100) : 0;
    fill.style.width = `${pct}%`;
    thumb.style.left = `${pct}%`;
    track.setAttribute("aria-valuenow", String(Math.round(pct)));
    wave.setAttribute("aria-valuenow", String(Math.round(pct)));
    curEl.textContent = fmt(c);
    if (d) durationEl.textContent = fmt(d);
    paintWave();
  };

  const setSrc = (next: string, mediaId?: string, mime?: string) => {
    const src = next.trim();
    const prevSrc = audio.dataset.src ?? "";
    if (src === prevSrc) {
      dom.dataset.empty = src ? "false" : "true";
      if (!src) durationEl.textContent = "--:--";
      return;
    }
    if (!src && !mediaId) {
      audio.removeAttribute("src");
      audio.load();
      dom.dataset.empty = "true";
      durationEl.textContent = "--:--";
      curEl.textContent = "0:00";
      fill.style.width = "0%";
      thumb.style.left = "0%";
      applyWave(fallbackWaveform(""));
      return;
    }
    dom.dataset.empty = "false";
    audio.dataset.src = src;
    setMediaSrc(audio, src, mediaId, mime);
    audio.load();
    applyWave(cachedWaveform(src) ?? fallbackWaveform(src));
    void decodeWaveform(src).then((peaks) => {
      if (peaks && audio.dataset.src === src) applyWave(peaks);
    });
  };

  const paintCover = (url: string) => {
    if (url) {
      coverImg.src = url;
      cover.classList.add("has-img");
    } else {
      coverImg.removeAttribute("src");
      cover.classList.remove("has-img");
    }
  };

  // ---------- 元数据编辑 ----------
  const wireText = (input: HTMLInputElement, key: "title" | "artist") => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const commit = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      const a = attrsNow();
      if (a && (a[key] ?? "") !== input.value) setAttr({ [key]: input.value });
    };
    input.addEventListener("input", () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const a = attrsNow();
        if (a && (a[key] ?? "") !== input.value) setAttr({ [key]: input.value });
      }, 650);
    });
    input.addEventListener("blur", commit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.blur();
      }
    });
  };
  wireText(titleInput, "title");
  wireText(artistInput, "artist");

  // ---------- 播放控制 ----------
  const paintPlay = (playing: boolean) => {
    dom.dataset.playing = playing ? "true" : "false";
    playBtn.setAttribute("aria-label", playing ? "暂停" : "播放");
    setIcon(playIcon, playing ? "pause" : "play");
  };
  const togglePlay = () => {
    if (!audio.getAttribute("src")) return;
    if (audio.paused) {
      void audio.play().catch(() => undefined);
    } else {
      audio.pause();
    }
  };

  const seekToRatio = (ratio: number) => {
    const d = getDuration();
    if (!d) return;
    audio.currentTime = Math.max(0, Math.min(1, ratio)) * d;
    paintProgress();
  };
  const bindSeek = (el: HTMLElement) => {
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      if (!rect.width) return;
      seekToRatio((e.clientX - rect.left) / rect.width);
      const move = (ev: PointerEvent) => {
        const r = el.getBoundingClientRect();
        if (r.width) seekToRatio((ev.clientX - r.left) / r.width);
      };
      const up = () => {
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
    });
    el.addEventListener("keydown", (e) => {
      const d = getDuration();
      if (!d) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        audio.currentTime = Math.min(d, audio.currentTime + 5);
        paintProgress();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        audio.currentTime = Math.max(0, audio.currentTime - 5);
        paintProgress();
      }
    });
  };
  bindSeek(wave);
  bindSeek(track);

  playBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    togglePlay();
  });
  backBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    audio.currentTime = Math.max(0, (audio.currentTime || 0) - 15);
    paintProgress();
  });
  fwdBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const d = getDuration();
    audio.currentTime = d ? Math.min(d, (audio.currentTime || 0) + 15) : audio.currentTime + 15;
    paintProgress();
  });
  audio.addEventListener("play", () => paintPlay(true));
  audio.addEventListener("pause", () => paintPlay(false));
  audio.addEventListener("ended", () => {
    paintPlay(false);
    paintProgress();
  });
  audio.addEventListener("timeupdate", paintProgress);
  audio.addEventListener("loadedmetadata", paintProgress);

  speed.addEventListener("change", () => {
    audio.playbackRate = Number(speed.value) || 1;
  });

  let lastVol = 0.8;
  const paintVolume = () => {
    const muted = audio.muted || audio.volume === 0;
    volume.value = String(muted ? 0 : audio.volume);
    setIcon(volIcon, muted ? "volume-x" : "volume-2");
    muteBtn.setAttribute("aria-label", muted ? "取消静音" : "静音");
  };
  audio.volume = 0.8;
  paintVolume();
  volume.addEventListener("input", () => {
    const v = Number(volume.value);
    audio.muted = v === 0;
    audio.volume = v;
    if (v > 0) lastVol = v;
    paintVolume();
  });
  muteBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (audio.muted || audio.volume === 0) {
      audio.muted = false;
      audio.volume = lastVol || 0.8;
    } else {
      lastVol = audio.volume;
      audio.muted = true;
    }
    paintVolume();
  });

  // ---------- 全屏 ----------
  let esc: ((e: KeyboardEvent) => void) | null = null;
  const setFull = (on: boolean) => {
    dom.classList.toggle("sj-ac--full", on);
    setIcon(fullIcon, on ? "minimize" : "maximize");
    fullBtn.setAttribute("aria-label", on ? "退出全屏" : "全屏播放");
    fullBtn.title = on ? "退出全屏" : "全屏播放";
    if (on) {
      esc = (e) => {
        if (e.key === "Escape") setFull(false);
      };
      document.addEventListener("keydown", esc);
    } else if (esc) {
      document.removeEventListener("keydown", esc);
      esc = null;
    }
  };
  fullBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    setFull(!dom.classList.contains("sj-ac--full"));
  });

  // ---------- 封面更换 ----------
  // 封面缩到 384px 的 JPEG data URL 写入节点 attrs：随正文 JSON 一起保存/备份，
  // 不额外产生媒体文件，也不会被媒体 GC 误删。
  coverBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    coverFile.click();
  });
  coverFile.addEventListener("change", () => {
    const file = coverFile.files?.[0];
    if (!file) return;
    void (async () => {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error("image decode failed"));
          img.src = url;
        });
        const size = 384;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx || !img.naturalWidth || !img.naturalHeight) return;
        const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        setAttr({ cover: canvas.toDataURL("image/jpeg", 0.82) });
      } catch {
        /* 封面导入失败不影响音频本身 */
      } finally {
        URL.revokeObjectURL(url);
        coverFile.value = "";
      }
    })();
  });

  // ---------- 删除 ----------
  del.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const pos = getPos();
    if (pos == null) return;
    const nd = view.state.doc.nodeAt(pos);
    if (nd) view.dispatch(view.state.tr.delete(pos, pos + nd.nodeSize));
  });

  titleInput.value = (node.attrs.title as string) || "";
  artistInput.value = (node.attrs.artist as string) || "";
  paintCover((node.attrs.cover as string) || "");
  setSrc(
    (node.attrs.src as string) || "",
    (node.attrs.mediaId as string) || "",
    (node.attrs.mime as string) || "audio/mp4",
  );
  paintProgress();
  applyWidth(typeof node.attrs.width === "number" ? (node.attrs.width as number) : null);
  pickMode();

  return {
    dom,
    stopEvent: (event) => {
      const t = event.target as HTMLElement | null;
      return !!t?.closest("button, input, select, .sj-ac__wave, .sj-ac__track, .sj-ac__handle, audio");
    },
    ignoreMutation: () => true,
    selectNode: () => dom.classList.add("is-selected"),
    deselectNode: () => dom.classList.remove("is-selected"),
    update: (nd) => {
      const src = (nd.attrs.src as string) || "";
      if (src !== (audio.dataset.src ?? ""))
        setSrc(src, (nd.attrs.mediaId as string) || "", (nd.attrs.mime as string) || "audio/mp4");
      if (
        document.activeElement !== titleInput &&
        titleInput.value !== ((nd.attrs.title as string) || "")
      ) {
        titleInput.value = (nd.attrs.title as string) || "";
      }
      if (
        document.activeElement !== artistInput &&
        artistInput.value !== ((nd.attrs.artist as string) || "")
      ) {
        artistInput.value = (nd.attrs.artist as string) || "";
      }
      if (coverImg.getAttribute("src") !== ((nd.attrs.cover as string) || "")) {
        paintCover((nd.attrs.cover as string) || "");
      }
      applyWidth(typeof nd.attrs.width === "number" ? (nd.attrs.width as number) : null);
      paintProgress();
      return true;
    },
    destroy: () => {
      audio.pause();
      audio.removeAttribute("src");
      ro?.disconnect();
      if (esc) document.removeEventListener("keydown", esc);
    },
  };
}

/**
 * 图片 NodeView：#3 单击图片不弹文本气泡（节点选区，见 hasTextSelection）；
 * 右下角拖拽按水平位移改宽度、高度 auto 锁定纵横比；右上角删除按钮移除图片。
 * 宽度持久化到节点 attrs.width，导出/重开保持。
 */
// 移动端：视频/音频用 asset 协议常因不支持 Range / CORS 无法播放。改为经 Tauri IPC 读取
// 媒体字节生成 blob URL（不依赖 HTTP Range，且按当前设备 DB 的真实文件解析，跨设备恢复也有效）。
const BLOB_CACHE = new Map<string, string>();
async function mediaBlobFromId(mediaId: string, mime: string): Promise<string | null> {
  const hit = BLOB_CACHE.get(mediaId);
  if (hit) return hit;
  try {
    const buf = await callCommand<ArrayBuffer>("read_media_bytes", { id: mediaId });
    if (!buf || typeof buf.byteLength !== "number" || buf.byteLength === 0) return null;
    const url = URL.createObjectURL(new Blob([buf], { type: mime || "application/octet-stream" }));
    BLOB_CACHE.set(mediaId, url);
    return url;
  } catch {
    return null;
  }
}
function setMediaSrc(
  el: HTMLVideoElement | HTMLAudioElement,
  src: string,
  mediaId?: string,
  mime?: string,
  onFail?: () => void,
) {
  if (!src && !mediaId) {
    el.removeAttribute("src");
    return;
  }
  el.src = src || "";
  // 桌面 / 非 Tauri：直接用 asset 地址（WebView2 支持 Range）。
  if (!isMobileUI() || !isTauri() || !mediaId) return;
  void mediaBlobFromId(mediaId, mime || "").then((url) => {
    if (url) {
      el.src = url;
      try {
        el.load();
      } catch {
        /* ignore */
      }
    } else {
      onFail?.();
    }
  });
}

/** 可勾选清单条目 NodeView：行首复选框写回节点 attrs.checked，正文可继续编辑。 */
function taskItemNodeView(node: Node, view: EditorView, getPos: () => number | undefined): NodeView {
  let current = node;
  const li = document.createElement("li");
  li.className = "sj-task";
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.className = "sj-task__cbx";
  cb.checked = Boolean(current.attrs.checked);
  li.setAttribute("data-checked", cb.checked ? "true" : "false");
  const content = document.createElement("div");
  content.className = "sj-task__content";
  cb.addEventListener("change", () => {
    const pos = getPos();
    if (typeof pos !== "number") return;
    view.dispatch(
      view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, checked: cb.checked }),
    );
  });
  li.append(cb, content);
  return {
    dom: li,
    contentDOM: content,
    update(updated) {
      if (updated.type.name !== "task_item") return false;
      current = updated;
      cb.checked = Boolean(updated.attrs.checked);
      li.setAttribute("data-checked", cb.checked ? "true" : "false");
      return true;
    },
  };
}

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
      // 缩放结束后把光标放到图片之后的段落并聚焦，避免「缩小后点空白无法继续输入」。
      const after = pos + nd.nodeSize;
      const sel = TextSelection.near(
        view.state.doc.resolve(Math.min(after, view.state.doc.content.size)),
      );
      view.dispatch(view.state.tr.setSelection(sel));
      view.focus();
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

  // 移动端：点击图片只选中节点、不弹出键盘（阻止 contenteditable 取光标后 blur）。
  img.addEventListener("pointerdown", (e) => {
    if (!isMobileUI()) return;
    e.preventDefault();
    const pos = getPos();
    if (pos != null) {
      try {
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
      } catch {
        /* 节点位置已变化，忽略 */
      }
    }
    view.dom.blur();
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

  const clearMedia = () => {
    if (video) {
      video.remove();
      video = null;
    }
  };

  // 无 src 且无 mediaId 时渲染占位（不创建 <video>）；否则渲染可播放视频。
  const render = (nd: Node) => {
    const src = (nd.attrs.src as string) || "";
    const mediaId = (nd.attrs.mediaId as string) || "";
    if (!src && !mediaId) {
      clearMedia();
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
    const fail = () => {
      // 取回失败：保留节点但给出可见提示，避免"整行消失"。
      if (placeholder || video === null) return;
      const ph = document.createElement("span");
      ph.className = "sj-media__empty";
      ph.textContent = "（视频暂无法在此设备播放）";
      clearMedia();
      dom.insertBefore(ph, del);
      placeholder = ph;
    };
    setMediaSrc(video, src, mediaId, (nd.attrs.mime as string) || "video/mp4", fail);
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
