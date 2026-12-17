import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import "prosemirror-view/style/prosemirror.css";
import { Button, Icon, useToast } from "../../components";
import { EditorController, type EditorSnapshotView } from "./controller";
import { EntrySession } from "./persistence";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  importImageBytes,
  importMediaBytes,
  importMediaFile,
  isTauri,
  normalizeError,
  pickMediaFileByKind,
} from "../../ipc/client";
import "./editor.css";

export interface EditorProps {
  date: string;
  categoryKey: string;
  /** 删除后重新起笔：本地新建空条目（不落库，输入后自动保存）。 */
  createOnMount?: boolean;
  /** 暴露给父组件的命令式接口（头部动作 / 删除当前条目）。 */
  apiRef?: MutableRefObject<EditorApi | null>;
  /** 每次成功保存后回调（用于刷新"当日已有"）。 */
  onSaved?: () => void;
  /** 编辑器状态变化（头部按钮 / 保存按钮使用）。 */
  onSnapshot?: (snap: EditorSnapshotView) => void;
  /** 正文末尾的分类胶囊等收尾内容。 */
  endSlot?: ReactNode;
  /** 移动端手动保存：关闭自动保存，靠显式保存按钮 + 卸载兜底。 */
  manualSave?: boolean;
}

/** 父级头部可调用的编辑动作。 */
export interface EditorApi {
  remove: () => Promise<boolean>;
  currentId: () => string;
  getSnapshot: () => EditorSnapshotView;
  subscribe: (fn: () => void) => () => void;
  saveNow: () => Promise<void>;
  undo: () => void;
  redo: () => void;
  insertMedia: (kind: "image" | "audio" | "video") => void;
  /** 移动端：用浏览器文件选择得到的 File 直接按字节导入（绕开 Android content:// 路径）。 */
  importMediaFromFile: (kind: "image" | "audio" | "video", file: File) => Promise<void>;
  insertHr: () => void;
  setParagraph: () => void;
  setHeading: (level: number) => void;
  toggleBlockquote: () => void;
  toggleList: (ordered: boolean) => void;
  toggleTaskList: () => void;
  toggleCode: () => void;
  clearMarks: () => void;
  toggleMark: (name: string) => void;
  toggleColor: (color: string) => void;
  setLink: (href: string) => void;
  removeLink: () => void;
  selectionText: () => string;
  currentLink: () => string;
  toggleReading: () => void;
}

const INITIAL_SNAP: EditorSnapshotView = {
  wordCount: 0,
  empty: true,
  marks: [],
  blockType: "paragraph",
  canUndo: false,
  canRedo: false,
  saveState: "idle",
  composing: false,
  reading: false,
  hasTextSelection: false,
};

/** 从文件路径取不含扩展名的标题。 */
function baseTitle(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  return name.replace(/\.[^.]+$/, "");
}

/** 真实 ProseMirror 编辑器：无边框标题 + 正文 + 文末分类胶囊；选区气泡与自动保存。 */
export default function Editor({
  date,
  categoryKey,
  createOnMount = false,
  apiRef,
  onSaved,
  onSnapshot,
  endSlot,
  manualSave,
}: EditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<EditorController | null>(null);
  const sessionRef = useRef<EntrySession | null>(null);
  const titleRef = useRef("");
  const onSavedRef = useRef(onSaved);
  const onSnapshotRef = useRef(onSnapshot);
  useEffect(() => {
    onSavedRef.current = onSaved;
    onSnapshotRef.current = onSnapshot;
  }, [onSaved, onSnapshot]);
  const [title, setTitle] = useState("");
  const [snap, setSnap] = useState<EditorSnapshotView>(INITIAL_SNAP);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkVal, setLinkVal] = useState("");
  // 滚动时重算选区气泡位置，避免气泡停留在旧位置。
  const [, setScrollTick] = useState(0);
  // 气泡实际宽度（含内联链接输入时更宽），用于把中心点夹在编辑区内，避免边缘被裁切。
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [bubbleW, setBubbleW] = useState(160);
  const toast = useToast();

  const insertMediaByKind = useCallback(
    async (kind: "image" | "audio" | "video") => {
      if (!isTauri()) {
        toast("媒体导入需在应用内使用（npm run tauri dev）", "error");
        return;
      }
      try {
        const path = await pickMediaFileByKind(kind);
        if (!path) return; // 取消
        const asset = await importMediaFile(path, kind);
        ctrlRef.current?.insertMedia(
          kind,
          kind === "audio"
            ? {
                mediaId: asset.id,
                src: convertFileSrc(asset.path),
                title: baseTitle(path),
                artist: "",
                cover: "",
              }
            : { mediaId: asset.id, src: convertFileSrc(asset.path), alt: "" },
        );
        toast(kind === "image" ? "已插入图片" : kind === "audio" ? "已插入音频" : "已插入视频");
      } catch {
        toast("媒体导入失败", "error");
      }
    },
    [toast],
  );

  // 移动端媒体导入：File → 字节 → 后端内容寻址入库（与 Windows 拖拽/粘贴同一管线，绕开 content://）。
  const importMediaFromFile = useCallback(
    async (kind: "image" | "audio" | "video", file: File) => {
      if (!isTauri()) {
        toast("媒体导入需在应用内使用", "error");
        return;
      }
      try {
        const buf = Array.from(new Uint8Array(await file.arrayBuffer()));
        if (kind === "image") {
          const asset = await importImageBytes(buf);
          ctrlRef.current?.insertMedia("image", {
            mediaId: asset.id,
            src: convertFileSrc(asset.path),
            alt: "",
          });
        } else {
          const asset = await importMediaBytes(kind, file.name, buf);
          ctrlRef.current?.insertMedia(
            kind,
            kind === "audio"
              ? {
                  mediaId: asset.id,
                  src: convertFileSrc(asset.path),
                  title: baseTitle(file.name),
                  artist: "",
                  cover: "",
                }
              : { mediaId: asset.id, src: convertFileSrc(asset.path), poster: "" },
          );
        }
        toast(kind === "image" ? "已插入图片" : kind === "audio" ? "已插入音频" : "已插入视频");
      } catch {
        toast("媒体导入失败", "error");
      }
    },
    [toast],
  );

  // 选区消失时收起内联链接输入。
  useEffect(() => {
    if (!snap.hasTextSelection) setLinkOpen(false);
  }, [snap.hasTextSelection]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    setReady(false);
    setLoadError(null);
    const session = new EntrySession(date, categoryKey);
    sessionRef.current = session;
    void (async () => {
      try {
        const savedDoc = createOnMount ? await session.createLocal() : await session.open();
        if (disposed) return;
        const draft = createOnMount ? null : await session.takeDraft();
        if (disposed) return;
        // 仅当草稿比已保存版本更新时才用草稿（保存成功后已清除草稿，正常不会有陈旧草稿）。
        const useDoc = draft && draft.doc && !draft.doc.eq(savedDoc) ? draft.doc : savedDoc;
        titleRef.current = session.getTitle();
        setTitle(session.getTitle());

        const ctrl = new EditorController(
          host,
          {
            manualSave,
            onPersist: async (input) => {
              await session.persist(input);
              onSavedRef.current?.();
            },
            onDraft: (input) => session.storeDraft(input),
            getTitle: () => titleRef.current,
            onFiles: async (files) => {
              for (const f of files) {
                try {
                  const buf = Array.from(new Uint8Array(await f.arrayBuffer()));
                  const type = f.type || "";
                  if (type.startsWith("image/")) {
                    const asset = await importImageBytes(buf);
                    ctrlRef.current?.insertMedia("image", {
                      mediaId: asset.id,
                      src: convertFileSrc(asset.path),
                      alt: "",
                    });
                  } else if (type.startsWith("audio/") || type.startsWith("video/")) {
                    const kind = type.startsWith("audio/") ? "audio" : "video";
                    const asset = await importMediaBytes(kind, f.name, buf);
                    ctrlRef.current?.insertMedia(
                      kind,
                      kind === "audio"
                        ? {
                            mediaId: asset.id,
                            src: convertFileSrc(asset.path),
                            title: baseTitle(f.name),
                            artist: "",
                            cover: "",
                          }
                        : {
                            mediaId: asset.id,
                            src: convertFileSrc(asset.path),
                            poster: "",
                          },
                    );
                  } else {
                    toast("不支持的文件类型", "error");
                  }
                } catch {
                  toast("媒体导入失败", "error");
                }
              }
            },
          },
          useDoc,
        );
        if (disposed) {
          ctrl.destroy();
          return;
        }
        ctrlRef.current = ctrl;

        const api: EditorApi = {
          remove: () => session.remove(),
          currentId: () => session.id,
          getSnapshot: () => ctrl.getSnapshot(),
          subscribe: (fn) => ctrl.subscribe(fn),
          saveNow: async () => {
            ctrl.touch();
            await ctrl.flushNow();
          },
          undo: () => ctrl.doUndo(),
          redo: () => ctrl.doRedo(),
          insertMedia: (kind) => {
            void insertMediaByKind(kind);
          },
          importMediaFromFile: (kind, file) => importMediaFromFile(kind, file),
          insertHr: () => ctrl.insertHr(),
          setParagraph: () => ctrl.setParagraph(),
          setHeading: (level) => ctrl.setHeading(level),
          toggleBlockquote: () => ctrl.toggleBlockquote(),
          toggleList: (ordered) => ctrl.toggleList(ordered),
          toggleTaskList: () => ctrl.toggleTaskList(),
          toggleCode: () => ctrl.toggleCode(),
          clearMarks: () => ctrl.clearMarks(),
          toggleMark: (name) => ctrl.toggleMark(name),
          toggleColor: (color) => ctrl.toggleColor(color),
          setLink: (href) => ctrl.setLink(href),
          removeLink: () => ctrl.removeLink(),
          selectionText: () => ctrl.selectionText(),
          currentLink: () => ctrl.currentLink(),
          toggleReading: () => ctrl.setReading(!ctrl.getSnapshot().reading),
        };
        if (apiRef) apiRef.current = api;

        const push = () => {
          const next = ctrl.getSnapshot();
          setSnap({ ...next });
          onSnapshotRef.current?.(next);
        };
        ctrl.subscribe(push);
        push();
        setReady(true);
        if (draft && draft.doc && !draft.doc.eq(savedDoc)) toast("已恢复未保存的草稿");
      } catch (e) {
        if (!disposed) setLoadError(normalizeError(e).message);
      }
    })();

    return () => {
      disposed = true;
      const ctrl = ctrlRef.current;
      if (ctrl) {
        void ctrl.flushNow();
        ctrl.destroy();
      }
      ctrlRef.current = null;
      sessionRef.current = null;
      if (apiRef) apiRef.current = null;
      setReady(false);
    };
  }, [
    date,
    categoryKey,
    createOnMount,
    apiRef,
    toast,
    attempt,
    insertMediaByKind,
    importMediaFromFile,
    manualSave,
  ]);

  const onTitle = useCallback((v: string) => {
    titleRef.current = v;
    setTitle(v);
    sessionRef.current?.setTitle(v);
    ctrlRef.current?.touch();
  }, []);

  const ctrl = () => ctrlRef.current;

  const bubbleStyle = (() => {
    if (!snap.hasTextSelection || snap.composing || snap.reading || loadError) return null;
    const rect = ctrlRef.current?.selectionRect();
    const surface = surfaceRef.current?.getBoundingClientRect();
    if (!rect || !surface) return null;
    // 选区贴近首行、上方空间不足（<48px）时翻到选区下方，避免气泡压住第一行文字。
    const BUBBLE_H = 40;
    const GAP = 6;
    const spaceAbove = rect.top - surface.top;
    const placeBelow = spaceAbove < BUBBLE_H + GAP + 8;
    const top = placeBelow
      ? Math.min(rect.bottom - surface.top + GAP, surface.height - BUBBLE_H)
      : Math.max(GAP, spaceAbove - BUBBLE_H - GAP);
    const half = bubbleW / 2;
    const center = rect.left - surface.left;
    const left = Math.min(Math.max(center, 4 + half), Math.max(4 + half, surface.width - 4 - half));
    return { top, left } as const;
  })();

  useLayoutEffect(() => {
    const el = bubbleRef.current;
    if (!el) return;
    const w = el.offsetWidth;
    if (w > 0) setBubbleW((prev) => (Math.abs(prev - w) > 1 ? w : prev));
  }, [snap.hasTextSelection, linkOpen]);

  return (
    <div className="sj-editor">
      <div
        className="sj-ed-scroll"
        ref={scrollRef}
        onScroll={() => setScrollTick((t) => (t + 1) % 1000)}
      >
        <div className="sj-ed-article">
          {snap.reading && (
            <div className="sj-reading-bar">
              <span>阅读模式</span>
              <button type="button" onClick={() => ctrl()?.setReading(false)}>
                退出阅读
              </button>
            </div>
          )}
          {snap.saveState === "error" && (
            <div className="sj-ed-savefail" role="alert">
              <span>保存失败，内容仍在本地草稿中。</span>
              <button type="button" onClick={() => void ctrl()?.flushNow()}>
                重试
              </button>
            </div>
          )}

          <input
            className="sj-ed-title"
            placeholder="写一个标题…"
            value={title}
            disabled={snap.reading || !!loadError}
            aria-label="日记标题"
            onChange={(e) => onTitle(e.currentTarget.value)}
          />

          <div
            className="sj-ed-surface"
            ref={surfaceRef}
            data-ready={ready}
            data-reading={snap.reading}
          >
            {loadError ? (
              <div className="sj-ed-error">
                <p>正文加载失败</p>
                <p className="sj-note">{loadError}</p>
                <Button variant="primary" onClick={() => setAttempt((a) => a + 1)}>
                  重试
                </Button>
              </div>
            ) : (
              <div ref={hostRef} className="sj-pm-host" />
            )}
            {!ready && !loadError && <div className="sj-ed-loading">正在载入今天的日记…</div>}

            {bubbleStyle && (
              <div
                className="sj-bubble"
                ref={bubbleRef}
                style={bubbleStyle}
                onMouseDown={(e) => e.preventDefault()}
              >
                <button
                  type="button"
                  aria-label="加粗"
                  onClick={() => ctrl()?.toggleMark("strong")}
                >
                  <strong>B</strong>
                </button>
                <button type="button" aria-label="斜体" onClick={() => ctrl()?.toggleMark("em")}>
                  <em>I</em>
                </button>
                <button
                  type="button"
                  aria-label="下划线"
                  onClick={() => ctrl()?.toggleMark("underline")}
                >
                  <u>U</u>
                </button>
                <button
                  type="button"
                  aria-label="高亮"
                  onClick={() => ctrl()?.toggleMark("highlight")}
                >
                  <Icon name="highlight" size={16} />
                </button>
                <button
                  type="button"
                  aria-label="删除线"
                  onClick={() => ctrl()?.toggleMark("strike")}
                >
                  <Icon name="strikethrough" size={16} />
                </button>
                <button
                  type="button"
                  aria-label="行内代码"
                  onClick={() => ctrl()?.toggleMark("code")}
                >
                  <Icon name="code" size={16} />
                </button>
                {linkOpen ? (
                  <form
                    className="sj-bubble-link"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const url = linkVal.trim();
                      if (url) ctrl()?.setLink(url);
                      setLinkOpen(false);
                      setLinkVal("");
                    }}
                  >
                    <input
                      className="sj-bubble-link__input"
                      autoFocus
                      type="url"
                      inputMode="url"
                      aria-label="链接地址"
                      placeholder="https://"
                      value={linkVal}
                      onChange={(e) => setLinkVal(e.currentTarget.value)}
                    />
                    <button type="submit" aria-label="确定链接">
                      <Icon name="check" size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label="移除链接"
                      onClick={() => {
                        ctrl()?.removeLink();
                        setLinkOpen(false);
                      }}
                    >
                      <Icon name="link" size={16} />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    aria-label="链接"
                    onClick={() => {
                      setLinkVal("");
                      setLinkOpen(true);
                    }}
                  >
                    <Icon name="link" size={16} />
                  </button>
                )}
              </div>
            )}
          </div>

          {!loadError && endSlot && <div className="sj-ed-end">{endSlot}</div>}
        </div>
      </div>
    </div>
  );
}
