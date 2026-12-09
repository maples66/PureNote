import { useCallback, useEffect, useRef, useState } from "react";
import "prosemirror-view/style/prosemirror.css";
import { useToast } from "../../components";
import { EditorController, type EditorSnapshotView } from "./controller";
import { EntrySession } from "./persistence";
import { Toolbar } from "./Toolbar";
import "./editor.css";

export interface EditorProps {
  date: string;
  categoryKey: string;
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

/** 真实 ProseMirror 编辑器：正文 + 标题 + 三级工具栏 + 自动保存/草稿。 */
export default function Editor({ date, categoryKey }: EditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<EditorController | null>(null);
  const sessionRef = useRef<EntrySession | null>(null);
  const titleRef = useRef("");
  const [title, setTitle] = useState("");
  const [snap, setSnap] = useState<EditorSnapshotView>(INITIAL_SNAP);
  const [ready, setReady] = useState(false);
  const toast = useToast();

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    const session = new EntrySession(date, categoryKey);
    sessionRef.current = session;

    void (async () => {
      const savedDoc = await session.open();
      if (disposed) return;
      const draftDoc = await session.takeDraft();
      if (disposed) return;

      const useDoc = draftDoc && !draftDoc.eq(savedDoc) ? draftDoc : savedDoc;
      titleRef.current = session.getTitle();
      setTitle(session.getTitle());

      const ctrl = new EditorController(
        host,
        {
          onPersist: (input) => session.persist(input),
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
      if (draftDoc && !draftDoc.eq(savedDoc)) toast("已恢复未保存的草稿");
      await ctrl.flushNow().catch(() => undefined);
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
  }, [date, categoryKey, toast]);

  const onTitle = useCallback((v: string) => {
    titleRef.current = v;
    setTitle(v);
    sessionRef.current?.setTitle(v);
    ctrlRef.current?.touch();
  }, []);

  const toggleReading = useCallback(() => {
    const ctrl = ctrlRef.current;
    if (!ctrl) return;
    ctrl.setReading(!snap.reading);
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
        disabled={snap.reading}
        aria-label="日记标题"
        onChange={(e) => onTitle(e.currentTarget.value)}
      />

      <div className="sj-ed-surface" data-ready={ready} data-reading={snap.reading}>
        <div ref={hostRef} className="sj-pm-host" />
        {!ready && <div className="sj-ed-loading">正在载入今天的日记…</div>}
      </div>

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

      <div className="sj-ed-foot">
        <span className="sj-note">{snap.composing ? "输入中…" : `约 ${snap.wordCount} 字`}</span>
        <span className={`sj-save sj-save--${snap.saveState}`}>{saveLabel}</span>
      </div>
    </div>
  );
}
