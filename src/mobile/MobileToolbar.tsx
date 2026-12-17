import { useRef, useState, type MutableRefObject, type PointerEvent as RPointerEvent } from "react";
import Icon from "../components/Icon";
import type { EditorApi } from "../features/editor/Editor";
import { useSettings } from "../settings/store";
import { TOOL_DEFS, type ToolDef } from "./tools";

function runTool(a: EditorApi, t: ToolDef) {
  switch (t.id) {
    case "undo":
      a.undo();
      break;
    case "redo":
      a.redo();
      break;
    case "bold":
      a.toggleMark("strong");
      break;
    case "italic":
      a.toggleMark("em");
      break;
    case "underline":
      a.toggleMark("underline");
      break;
    case "strike":
      a.toggleMark("strike");
      break;
    case "highlight":
      a.toggleMark("highlight");
      break;
    case "code":
      a.toggleCode();
      break;
    case "quote":
      a.toggleBlockquote();
      break;
    case "bullet":
      a.toggleList(false);
      break;
    case "ordered":
      a.toggleList(true);
      break;
    case "tasklist":
      a.toggleTaskList();
      break;
    case "heading":
      a.setHeading(2);
      break;
    case "paragraph":
      a.setParagraph();
      break;
    case "eraser":
      a.clearMarks();
      break;
  }
}

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = accept;
    inp.style.display = "none";
    document.body.appendChild(inp);
    const done = (f: File | null) => {
      inp.remove();
      resolve(f);
    };
    inp.addEventListener("change", () => done((inp.files && inp.files[0]) || null));
    inp.addEventListener("cancel", () => done(null));
    inp.click();
  });
}

const SAVE_LABEL: Record<string, string> = {
  idle: "已保存",
  dirty: "保存",
  saving: "保存中",
  saved: "已保存",
  error: "重试",
};

/** 移动端底部工具栏：可滑动工具胶囊 + 固定尺寸保存胶囊；长按显示文字提示。 */
export default function MobileToolbar({
  apiRef,
  keyboardInset,
  saveState,
  onSave,
  onDelete,
}: {
  apiRef: MutableRefObject<EditorApi | null>;
  keyboardInset: number;
  saveState: string;
  onSave: () => void;
  onDelete: () => void;
}) {
  const { hiddenTools } = useSettings();
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const longFired = useRef(false);

  const visible = TOOL_DEFS.filter((t) => !t.hideable || !hiddenTools.includes(t.id));
  const saveDisabled = saveState === "idle" || saveState === "saved" || saveState === "saving";

  const startPress = (e: RPointerEvent<HTMLButtonElement>, label: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    longFired.current = false;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      longFired.current = true;
      setTip({ label, top: r.top, left: r.left + r.width / 2 });
    }, 420);
  };
  const cancelPress = () => {
    if (timer.current) window.clearTimeout(timer.current);
  };
  const hideTip = () => {
    cancelPress();
    setTip(null);
  };

  const onClick = async (t: ToolDef) => {
    if (longFired.current) {
      longFired.current = false;
      return;
    }
    const a = apiRef.current;
    if (t.id === "delete") {
      onDelete();
      return;
    }
    if (!a) return;
    if (t.media) {
      const accept = t.media === "image" ? "image/*" : t.media === "audio" ? "audio/*" : "video/*";
      const file = await pickFile(accept);
      if (file) await a.importMediaFromFile(t.media, file);
    } else {
      runTool(a, t);
    }
  };

  return (
    <div className="sj-m-tools" style={{ paddingBottom: `calc(8px + ${keyboardInset}px)` }}>
      <div className="sj-m-tools-inner">
        <div className="sj-m-tools-scroll">
          {visible.map((t) => (
            <button
              key={t.id}
              type="button"
              className={"sj-m-tool" + (t.id === "delete" ? " sj-m-tool--danger" : "")}
              aria-label={t.label}
              onMouseDown={(e) => e.preventDefault()}
              onPointerDown={(e) => startPress(e, t.label)}
              onPointerUp={hideTip}
              onPointerLeave={cancelPress}
              onPointerCancel={cancelPress}
              onClick={() => void onClick(t)}
            >
              {t.icon ? (
                <Icon name={t.icon} size={22} />
              ) : (
                <span className="sj-m-tool-text">{t.text}</span>
              )}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="sj-m-save-pill"
          data-state={saveState}
          disabled={saveDisabled}
          onClick={onSave}
        >
          {SAVE_LABEL[saveState] ?? "保存"}
        </button>
      </div>
      {tip && (
        <div className="sj-m-tip" style={{ top: tip.top - 10, left: tip.left }} role="tooltip">
          {tip.label}
        </div>
      )}
    </div>
  );
}
