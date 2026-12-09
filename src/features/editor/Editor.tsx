import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import "prosemirror-view/style/prosemirror.css";
import { Button, useToast } from "../../components";
import { EditorController, type EditorSnapshotView } from "./controller";
import { EntrySession } from "./persistence";
import { normalizeError } from "../../ipc/client";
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
  const ctrlRef = useRef<EditorController | null>(null);
  const sessionRef = useRef<EntrySession | null>(null);
  const titleRef = useRef("");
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
              onSaved?.();
            },
            onDraft: (input) => session.storeDraft(input),
            getTitle: () => titleRef.current,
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
  }, [date, categoryKey, createOnMount, apiRef, onSaved, toast, attempt]);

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
          undo={() => ctrl()?.doUndo()}
          redo={() => ctrl()?.doRedo()}
          toggleReading={toggleReading}
        />
      )}

      <div className="sj-ed-surface" data-ready={ready} data-reading={snap.reading}>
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
      </div>

      <div className="sj-ed-foot">
        <span className="sj-note">{snap.composing ? "输入中…" : `约 ${snap.wordCount} 字`}</span>
        <span className={`sj-save sj-save--${snap.saveState}`}>{saveLabel}</span>
      </div>
    </div>
  );
}
