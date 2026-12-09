import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import "prosemirror-view/style/prosemirror.css";
import { Button, Icon, useToast } from "../../components";
import { EditorController, type EditorSnapshotView } from "./controller";
import { EntrySession } from "./persistence";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  importImage,
  importImageBytes,
  isTauri,
  normalizeError,
  pickMediaFile,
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
  const toast = useToast();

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
        if (apiRef) apiRef.current = { remove: () => session.remove() };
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
                  const buf = new Uint8Array(await f.arrayBuffer());
                  const asset = await importImageBytes(Array.from(buf));
                  ctrlRef.current?.insertMedia("image", {
                    mediaId: asset.id,
                    src: convertFileSrc(asset.path),
                    alt: "",
                  });
                } catch {
                  toast("图片导入失败", "error");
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
  const saveLabel =
    snap.saveState === "saving"
      ? "正在保存"
      : snap.saveState === "saved"
        ? "已保存"
        : snap.saveState === "dirty"
          ? "未保存"
          : snap.saveState === "error"
            ? "保存失败"
            : "已保存";

  const bubbleStyle = (() => {
    if (!snap.hasTextSelection || snap.composing || snap.reading || loadError) return null;
    const rect = ctrlRef.current?.selectionRect();
    const surface = surfaceRef.current?.getBoundingClientRect();
    if (!rect || !surface) return null;
    return {
      top: Math.max(0, rect.top - surface.top - 42),
      left: Math.max(4, rect.left - surface.left - 60),
    } as const;
  })();

  return (
    <div className="sj-editor">
      <input
        className="sj-ed-title"
        placeholder="给今天一个标题（可选）"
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
          insertHr={() => ctrl()?.insertHr()}
          insertMedia={(kind, attrs) => {
            ctrl()?.insertMedia(kind, attrs);
            toast("已插入占位节点；媒体文件管线见 §5.6");
          }}
          insertImage={async () => {
            if (!isTauri()) {
              toast("图片导入需在应用内使用", "error");
              return;
            }
            try {
              const path = await pickMediaFile();
              if (!path) return;
              const asset = await importImage(path);
              ctrl()?.insertMedia("image", {
                mediaId: asset.id,
                src: convertFileSrc(asset.path),
                alt: "",
              });
              toast("已插入图片");
            } catch {
              toast("图片导入失败", "error");
            }
          }}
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
          <div className="sj-bubble" style={bubbleStyle} onMouseDown={(e) => e.preventDefault()}>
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
            <button
              type="button"
              aria-label="链接"
              onClick={() => {
                const url = window.prompt("链接地址");
                if (url) ctrl()?.setLink(url);
              }}
            >
              <Icon name="link" size={16} />
            </button>
          </div>
        )}
      </div>

      <div className="sj-ed-foot">
        <span className="sj-note">{snap.composing ? "输入中…" : `约 ${snap.wordCount} 字`}</span>
        <span className={`sj-save sj-save--${snap.saveState}`}>{saveLabel}</span>
      </div>
    </div>
  );
}
