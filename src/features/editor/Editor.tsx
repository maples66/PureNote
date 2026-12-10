import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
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
import { Toolbar } from "./Toolbar";
import "./editor.css";

export interface EditorProps {
  date: string;
  categoryKey: string;
  /** 删除后重新起笔：本地新建空条目（不落库，输入后自动保存）。 */
  createOnMount?: boolean;
  /** 暴露给父组件的命令式接口（删除当前条目）。 */
  apiRef?: MutableRefObject<EditorApi | null>;
  /** 每次成功保存后回调（用于刷新"当日已有"）。 */
  onSaved?: () => void;
}

export interface EditorApi {
  /** 删除当前条目；返回是否真的删除了已存在的条目。 */
  remove: () => Promise<boolean>;
  /** 当前条目的后端 id；未落库（尚未保存）时为空串。 */
  currentId: () => string;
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

/** 真实 ProseMirror 编辑器：正文 + 标题 + 三级工具栏 + 自动保存/草稿。失败可重试。 */
export default function Editor({
  date,
  categoryKey,
  createOnMount = false,
  apiRef,
  onSaved,
}: EditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<EditorController | null>(null);
  const sessionRef = useRef<EntrySession | null>(null);
  const titleRef = useRef("");
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);
  const [title, setTitle] = useState("");
  const [snap, setSnap] = useState<EditorSnapshotView>(INITIAL_SNAP);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkVal, setLinkVal] = useState("");
  // #4：气泡实际宽度（含内联链接输入时更宽），用于把中心点夹在编辑区内，避免边缘被裁切。
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [bubbleW, setBubbleW] = useState(160);
  // L6：保存成功状态短暂显示，1.5s 后淡出隐藏，不长期占位。
  const [showSaved, setShowSaved] = useState(false);
  useEffect(() => {
    if (snap.saveState !== "saved") {
      setShowSaved(false);
      return;
    }
    setShowSaved(true);
    const t = setTimeout(() => setShowSaved(false), 1500);
    return () => clearTimeout(t);
  }, [snap.saveState]);
  const toast = useToast();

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
        if (apiRef)
          apiRef.current = { remove: () => session.remove(), currentId: () => session.id };
        const draft = createOnMount ? null : await session.takeDraft();
        if (disposed) return;
        // 仅当草稿比已保存版本更新时才用草稿（保存成功后已清除草稿，正常不会有陈旧草稿）。
        const useDoc = draft && draft.doc && !draft.doc.eq(savedDoc) ? draft.doc : savedDoc;
        titleRef.current = session.getTitle();
        setTitle(session.getTitle());

        const ctrl = new EditorController(
          host,
          {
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
                    ctrlRef.current?.insertMedia(kind, {
                      mediaId: asset.id,
                      src: convertFileSrc(asset.path),
                      poster: "",
                    });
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
        ctrl.subscribe(() => setSnap({ ...ctrl.getSnapshot() }));
        setSnap(ctrl.getSnapshot());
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
      setReady(false);
    };
  }, [date, categoryKey, createOnMount, apiRef, toast, attempt]);

  const onTitle = useCallback((v: string) => {
    titleRef.current = v;
    setTitle(v);
    sessionRef.current?.setTitle(v);
    ctrlRef.current?.touch();
  }, []);

  const toggleReading = useCallback(() => {
    ctrlRef.current?.setReading(!snap.reading);
  }, [snap.reading]);

  const ctrl = () => ctrlRef.current;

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
        ctrlRef.current?.insertMedia(kind, {
          mediaId: asset.id,
          src: convertFileSrc(asset.path),
          alt: "",
        });
        toast(kind === "image" ? "已插入图片" : kind === "audio" ? "已插入音频" : "已插入视频");
      } catch {
        toast("媒体导入失败", "error");
      }
    },
    [toast],
  );

  const saveLabel =
    snap.saveState === "saving"
      ? "正在保存"
      : snap.saveState === "saved"
        ? showSaved
          ? "已保存"
          : ""
        : snap.saveState === "dirty"
          ? "未保存"
          : snap.saveState === "error"
            ? "保存失败"
            : "";

  const bubbleStyle = (() => {
    if (!snap.hasTextSelection || snap.composing || snap.reading || loadError) return null;
    const rect = ctrlRef.current?.selectionRect();
    const surface = surfaceRef.current?.getBoundingClientRect();
    if (!rect || !surface) return null;
    // L8：选区贴近首行、上方空间不足（<48px）时翻到选区下方，避免气泡压住第一行文字；
    // 左右都限制在表面容器内（≤60 内缩），滚动后仍贴合。
    const BUBBLE_H = 40;
    const GAP = 6;
    const spaceAbove = rect.top - surface.top;
    const placeBelow = spaceAbove < BUBBLE_H + GAP + 8;
    const top = placeBelow
      ? Math.min(rect.bottom - surface.top + GAP, surface.height - BUBBLE_H)
      : Math.max(GAP, spaceAbove - BUBBLE_H - GAP);
    const half = bubbleW / 2;
    const center = rect.left - surface.left;
    // 气泡以中心点定位（CSS translateX(-50%)）；把中心夹在 [4+half, width-4-half]，边缘也完整显示。
    const left = Math.min(Math.max(center, 4 + half), Math.max(4 + half, surface.width - 4 - half));
    return { top, left } as const;
  })();

  // 测量气泡真实宽度（链接输入展开时更宽），据此夹取位置。
  useLayoutEffect(() => {
    const el = bubbleRef.current;
    if (!el) return;
    const w = el.offsetWidth;
    if (w > 0) setBubbleW((prev) => (Math.abs(prev - w) > 1 ? w : prev));
  }, [linkOpen]);

  return (
    <div className="sj-editor">
      <input
        className="sj-ed-title"
        placeholder="给今天一个标题"
        value={title}
        disabled={snap.reading || !!loadError}
        aria-label="日记标题"
        onChange={(e) => onTitle(e.currentTarget.value)}
      />

      {!loadError && (
        <Toolbar
          snap={snap}
          toggleMark={(n) => ctrl()?.toggleMark(n)}
          setParagraph={() => ctrl()?.setParagraph()}
          setHeading={(l) => ctrl()?.setHeading(l)}
          toggleBlockquote={() => ctrl()?.toggleBlockquote()}
          toggleList={(o) => ctrl()?.toggleList(o)}
          toggleCode={() => ctrl()?.toggleCode()}
          clearMarks={() => ctrl()?.clearMarks()}
          toggleColor={(c) => ctrl()?.toggleColor(c)}
          insertHr={() => ctrl()?.insertHr()}
          insertImage={() => insertMediaByKind("image")}
          insertAudio={() => insertMediaByKind("audio")}
          insertVideo={() => insertMediaByKind("video")}
          undo={() => ctrl()?.doUndo()}
          redo={() => ctrl()?.doRedo()}
          toggleReading={toggleReading}
        />
      )}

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
            <button type="button" aria-label="加粗" onClick={() => ctrl()?.toggleMark("strong")}>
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
            <button type="button" aria-label="高亮" onClick={() => ctrl()?.toggleMark("highlight")}>
              <Icon name="quote" size={16} />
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

      <div className="sj-ed-foot">
        <span className="sj-note">{snap.composing ? "输入中…" : `${snap.wordCount} 字`}</span>
        <span className={`sj-save sj-save--${snap.saveState}`}>{saveLabel}</span>
      </div>
    </div>
  );
}
