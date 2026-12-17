import { useCallback, useEffect, useRef, useState } from "react";
import "prosemirror-view/style/prosemirror.css";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Button, Dialog, Icon, IconButton, Popover, PopoverItem, TextInput, useToast } from "../../components";
import { EditorController, type EditorSnapshotView } from "../editor/controller";
import QuickTools, { type QuickToolDef } from "../editor/QuickTools";
import { docFromJson } from "../editor/serialize";
import { setSettings, useSettings } from "../../settings/store";
import {
  addMemoCategory,
  importImageBytes,
  importMediaBytes,
  importMediaFile,
  isTauri,
  normalizeError,
  pickMediaFileByKind,
  saveMemo,
} from "../../ipc/client";
import type { MemoCategoryDTO, MemoDTO, SaveMemoInputDTO } from "../../ipc/types";
import MemoSchedule, { type ScheduleValue } from "./MemoSchedule";
import CategoryColorPicker, { CATEGORY_DEFAULT_COLOR } from "../settings/CategoryColorPicker";
import { FREQ_LABELS, type Freq } from "./memoTime";
import "./memo.css";

export interface MemoEditorProps {
  memo: MemoDTO;
  categories: MemoCategoryDTO[];
  onPersisted: (memo: MemoDTO) => void;
  onCategoryAdded: (cat: MemoCategoryDTO) => void;
  onDelete: (memo: MemoDTO) => void;
}

function baseTitle(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  return name.replace(/\.[^.]+$/, "");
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

/** 便签编辑器：分类胶囊(照搬日记)+频次/提醒弹层+撤销/重做/媒体/更多工具栏；子任务=正文内联清单。 */
export default function MemoEditor({ memo, categories, onPersisted, onCategoryAdded, onDelete }: MemoEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<EditorController | null>(null);
  const toast = useToast();
  const settings = useSettings();
  const quickTools: QuickToolDef[] = [
    { id: "bold", label: "加粗", icon: "bold", run: () => ctrlRef.current?.toggleMark("strong") },
    { id: "italic", label: "斜体", icon: "italic", run: () => ctrlRef.current?.toggleMark("em") },
    { id: "underline", label: "下划线", icon: "underline", run: () => ctrlRef.current?.toggleMark("underline") },
    { id: "highlight", label: "高亮", icon: "highlight", run: () => ctrlRef.current?.toggleMark("highlight") },
    { id: "strike", label: "删除线", icon: "strikethrough", run: () => ctrlRef.current?.toggleMark("strike") },
    { id: "quote", label: "引用", icon: "quote", run: () => ctrlRef.current?.toggleBlockquote() },
    { id: "bullet", label: "无序列表", icon: "list", run: () => ctrlRef.current?.toggleList(false) },
    { id: "ordered", label: "有序列表", icon: "list-ordered", run: () => ctrlRef.current?.toggleList(true) },
    { id: "task", label: "可勾选清单", icon: "check-circle", run: () => ctrlRef.current?.toggleTaskList() },
    { id: "code", label: "代码块", icon: "code", run: () => ctrlRef.current?.toggleCode() },
    { id: "hr", label: "分割线", text: "―", run: () => ctrlRef.current?.insertHr() },
    { id: "clear", label: "清除格式", icon: "eraser", run: () => ctrlRef.current?.clearMarks() },
    { id: "image", label: "插入图片", icon: "image", run: () => void mediaByKind("image") },
    { id: "audio", label: "插入音频", icon: "mic", run: () => void mediaByKind("audio") },
    { id: "video", label: "插入视频", icon: "video", run: () => void mediaByKind("video") },
  ];

  const [title, setTitle] = useState(memo.title ?? "");
  const [categoryKey, setCategoryKey] = useState<string | null>(memo.categoryKey);
  const [fav, setFav] = useState(memo.fav);
  const [pin, setPin] = useState(memo.pin);
  const [freq, setFreq] = useState<Freq>(memo.freq);
  const [snap, setSnap] = useState<EditorSnapshotView>(INITIAL_SNAP);
  const [schedOpen, setSchedOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newCat, setNewCat] = useState("");
  const [newColor, setNewColor] = useState(CATEGORY_DEFAULT_COLOR);

  const titleRef = useRef(title);
  const onPersistedRef = useRef(onPersisted);
  useEffect(() => {
    onPersistedRef.current = onPersisted;
  }, [onPersisted]);

  const metaRef = useRef({
    id: memo.id,
    categoryKey: memo.categoryKey,
    fav: memo.fav,
    pin: memo.pin,
    freq: memo.freq as Freq,
    fdays: memo.fdays,
    fmdates: memo.fmdates,
    ftime: memo.ftime,
    remind: memo.remind !== false,
    deadline: memo.deadline,
    done: memo.done,
    revision: memo.revision,
  });

  // 列表勾选完成/保存会改变 memo.revision/done/deadline：同步进 metaRef，避免编辑器重挂载丢焦点或写入过期修订。
  useEffect(() => {
    metaRef.current.revision = memo.revision;
    metaRef.current.done = memo.done;
    metaRef.current.deadline = memo.deadline;
    metaRef.current.fdays = memo.fdays;
    metaRef.current.fmdates = memo.fmdates;
    metaRef.current.ftime = memo.ftime;
    metaRef.current.remind = memo.remind !== false;
    metaRef.current.freq = memo.freq as Freq;
    metaRef.current.categoryKey = memo.categoryKey;
    metaRef.current.fav = memo.fav;
    metaRef.current.pin = memo.pin;
  }, [
    memo.revision,
    memo.done,
    memo.deadline,
    memo.fdays,
    memo.fmdates,
    memo.ftime,
    memo.remind,
    memo.freq,
    memo.categoryKey,
    memo.fav,
    memo.pin,
  ]);

  const persist = useCallback(async (input: { bodyJson: string; plainText: string; title: string }) => {
    const base = metaRef.current;
    const payload: SaveMemoInputDTO = {
      id: base.id,
      title: input.title.trim() ? input.title : null,
      bodyJson: input.bodyJson,
      plainText: input.plainText,
      categoryKey: base.categoryKey,
      fav: base.fav,
      pin: base.pin,
      freq: base.freq,
      fdays: base.fdays,
      fmdates: base.fmdates,
      ftime: base.ftime,
      remind: base.remind,
      deadline: base.deadline,
      done: base.done,
      expectedRevision: base.revision,
    };
    const saved = await saveMemo(payload);
    metaRef.current = { ...metaRef.current, revision: saved.revision };
    onPersistedRef.current?.(saved);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    const ctrl = new EditorController(
      host,
      {
        onPersist: (input) => persist(input),
        getTitle: () => titleRef.current,
        onFiles: async (files) => {
          for (const f of files) {
            const type = f.type || "";
            if (type.startsWith("image/")) void importImage(f);
            else if (type.startsWith("audio/") || type.startsWith("video/"))
              void importMediaFileInto(type.startsWith("audio/") ? "audio" : "video", f);
            else toast("不支持的文件类型", "error");
          }
        },
      },
      docFromJson(memo.bodyJson),
    );
    if (disposed) {
      ctrl.destroy();
      return;
    }
    ctrlRef.current = ctrl;
    const push = () => setSnap({ ...ctrl.getSnapshot() });
    ctrl.subscribe(push);
    push();
    return () => {
      disposed = true;
      const c = ctrlRef.current;
      if (c) {
        void c.flushNow();
        c.destroy();
      }
      ctrlRef.current = null;
    };
    // 仅在切换便签（memo.id 变化）时重建编辑器；保存导致的 bodyJson 变化不重建，避免丢焦点。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memo.id, persist]);

  const mark = (name: string) => ctrlRef.current?.toggleMark(name);
  const changeTitle = (v: string) => {
    titleRef.current = v;
    setTitle(v);
    ctrlRef.current?.touch();
  };
  const commitMeta = (patch: Partial<typeof metaRef.current>) => {
    metaRef.current = { ...metaRef.current, ...patch };
    ctrlRef.current?.touch();
  };
  const pickCat = (key: string | null) => {
    setCategoryKey(key);
    commitMeta({ categoryKey: key });
  };
  const toggleFav = () => {
    const v = !fav;
    setFav(v);
    commitMeta({ fav: v });
  };
  const togglePin = () => {
    const v = !pin;
    setPin(v);
    commitMeta({ pin: v });
  };
  const applySchedule = (v: ScheduleValue) => {
    setFreq(v.freq);
    commitMeta({ freq: v.freq, fdays: v.fdays, fmdates: v.fmdates, ftime: v.ftime, remind: v.remind, deadline: v.deadline });
  };

  // 悬停分类胶囊滚轮快速切换（带节流）。
  const wheelLock = useRef(0);
  const visibleCategories = categories.filter((c) => !c.hidden);
  const cycleCategory = (dir: number) => {
    if (visibleCategories.length < 2) return;
    const now = Date.now();
    if (now - wheelLock.current < 140) return;
    wheelLock.current = now;
    const idx = Math.max(0, visibleCategories.findIndex((c) => c.key === categoryKey));
    const next = visibleCategories[(idx + dir + visibleCategories.length) % visibleCategories.length];
    if (next) pickCat(next.key);
  };

  const submitNewCat = async () => {
    const label = newCat.trim();
    if (!label) return;
    try {
      const cat = await addMemoCategory(label, newColor);
      onCategoryAdded(cat);
      pickCat(cat.key);
      setNewCat("");
      setNewColor(CATEGORY_DEFAULT_COLOR);
      setAddOpen(false);
      toast("已新增分类");
    } catch (e) {
      toast(normalizeError(e).message || "新增分类失败", "error");
    }
  };

  const curCat = categories.find((c) => c.key === categoryKey) ?? null;
  const saveStateText =
    snap.saveState === "saving"
      ? "正在保存"
      : snap.saveState === "saved"
        ? "已保存"
        : snap.saveState === "dirty"
          ? "未保存"
          : snap.saveState === "error"
            ? "保存失败"
            : "未更改";

  return (
    <div className="sj-memo-edit">
      <div className="sj-memo-head">
        <div className="sj-memo-head-group">
          <div className="sj-memo-catwrap" onWheel={(e) => e.deltaY !== 0 && cycleCategory(e.deltaY > 0 ? 1 : -1)}>
            <Popover
              label="切换分类"
              align="start"
              trigger={
                <span className="sj-memo-catchip">
                  <span className="sj-cat-dot" style={{ background: curCat?.color ?? "var(--sj-ink-3)" }} />
                  <span>{curCat?.label ?? "未分类"}</span>
                </span>
              }
            >
              {visibleCategories.map((c) => (
                <PopoverItem key={c.key} onClick={() => pickCat(c.key)}>
                  <span className="sj-cat-dot" style={{ background: c.color }} />
                  {c.label}
                  {c.key === categoryKey && <Icon name="check" size={14} />}
                </PopoverItem>
              ))}
              <PopoverItem icon="plus" onClick={() => setAddOpen(true)}>
                新增分类
              </PopoverItem>
            </Popover>
          </div>

          <button type="button" className="sj-memo-freqchip" onClick={() => setSchedOpen(true)}>
            <Icon name="clock" size={15} />
            {FREQ_LABELS[freq] ?? "不设重复"}
          </button>
        </div>

        <QuickTools
          className="sj-memo-quickbar"
          tools={quickTools}
          value={settings.quickToolsMemo ?? []}
          onChange={(ids) => setSettings({ quickToolsMemo: ids })}
        />

        <div className="sj-memo-head-tools">
          <span className="sj-memo-hdiv" aria-hidden />
          <IconButton icon="undo" label="撤销" size={19} disabled={!snap.canUndo} onClick={() => ctrlRef.current?.doUndo()} />
          <IconButton icon="redo" label="重做" size={19} disabled={!snap.canRedo} onClick={() => ctrlRef.current?.doRedo()} />
          <Popover
            label="插入媒体"
            align="end"
            trigger={
              <span className="sj-memo-more">
                <Icon name="image" size={19} />
              </span>
            }
          >
            <PopoverItem icon="image" onClick={() => void mediaByKind("image")}>
              图片
            </PopoverItem>
            <PopoverItem icon="mic" onClick={() => void mediaByKind("audio")}>
              音频
            </PopoverItem>
            <PopoverItem icon="video" onClick={() => void mediaByKind("video")}>
              视频
            </PopoverItem>
          </Popover>
          <Popover
            label="更多操作"
            align="end"
            trigger={
              <span className="sj-memo-more">
                <Icon name="more-horizontal" size={20} />
              </span>
            }
          >
            <div className="sj-menu-label">格式</div>
            <PopoverItem onClick={() => mark("strong")}>加粗</PopoverItem>
            <PopoverItem onClick={() => mark("em")}>斜体</PopoverItem>
            <PopoverItem onClick={() => mark("underline")}>下划线</PopoverItem>
            <PopoverItem onClick={() => mark("strike")}>删除线</PopoverItem>
            <PopoverItem onClick={() => ctrlRef.current?.toggleList(false)}>无序列表</PopoverItem>
            <PopoverItem onClick={() => ctrlRef.current?.toggleList(true)}>有序列表</PopoverItem>
            <PopoverItem onClick={() => ctrlRef.current?.toggleTaskList()}>可勾选清单</PopoverItem>
            <PopoverItem onClick={() => ctrlRef.current?.toggleBlockquote()}>引用</PopoverItem>
            <PopoverItem onClick={() => ctrlRef.current?.clearMarks()}>清除格式</PopoverItem>
          </Popover>

          <span className="sj-memo-hdiv" aria-hidden />
          <span className="sj-memo-status" data-state={snap.saveState}>
            {saveStateText}
          </span>
          <IconButton label={fav ? "取消收藏" : "收藏"} icon="bookmark" active={fav} onClick={toggleFav} />
          <IconButton label={pin ? "取消置顶" : "置顶"} icon="arrow-up" active={pin} onClick={togglePin} />
          <IconButton label="删除" icon="trash" onClick={() => onDelete(memo)} />
        </div>
      </div>

      <input className="sj-memo-title" placeholder="标题" value={title} onChange={(e) => changeTitle(e.target.value)} />

      <div className="sj-memo-body sj-doc" ref={hostRef} />

      <MemoSchedule memo={memo} open={schedOpen} onClose={() => setSchedOpen(false)} onApply={applySchedule} />

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="新增备忘录分类"
        footer={
          <>
            <Button onClick={() => setAddOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void submitNewCat()}>
              添加
            </Button>
          </>
        }
      >
        <div className="sj-sched">
          <TextInput label="分类名称" value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="如 学习" />
          <div className="sj-sched-sub" style={{ marginTop: 12 }}>
            颜色
          </div>
          <CategoryColorPicker value={newColor} onChange={setNewColor} />
        </div>
      </Dialog>
    </div>
  );

  async function mediaByKind(kind: "image" | "audio" | "video") {
    if (!isTauri()) {
      toast("媒体导入需在应用内使用", "error");
      return;
    }
    try {
      const path = await pickMediaFileByKind(kind);
      if (!path) return;
      const asset = await importMediaFile(path, kind);
      insertMediaAsset(kind, asset.id, asset.path, baseTitle(path));
    } catch (e) {
      toast(normalizeError(e).message || "媒体导入失败", "error");
    }
  }

  async function importImage(f: File) {
    if (!isTauri()) {
      toast("图片导入需在应用内使用", "error");
      return;
    }
    try {
      const buf = Array.from(new Uint8Array(await f.arrayBuffer()));
      const asset = await importImageBytes(buf);
      insertMediaAsset("image", asset.id, asset.path, "");
    } catch (e) {
      toast(normalizeError(e).message || "图片导入失败", "error");
    }
  }

  async function importMediaFileInto(kind: "audio" | "video", f: File) {
    if (!isTauri()) {
      toast("媒体导入需在应用内使用", "error");
      return;
    }
    try {
      const buf = Array.from(new Uint8Array(await f.arrayBuffer()));
      const asset = await importMediaBytes(kind, f.name, buf);
      insertMediaAsset(kind, asset.id, asset.path, baseTitle(f.name));
    } catch (e) {
      toast(normalizeError(e).message || "媒体导入失败", "error");
    }
  }

  function insertMediaAsset(
    kind: "image" | "audio" | "video",
    mediaId: string,
    path: string,
    title: string,
  ) {
    const src = convertFileSrc(path);
    if (kind === "image") ctrlRef.current?.insertMedia("image", { mediaId, src, alt: "" });
    else if (kind === "audio")
      ctrlRef.current?.insertMedia("audio", { mediaId, src, title, artist: "", cover: "" });
    else ctrlRef.current?.insertMedia("video", { mediaId, src, poster: "" });
    toast("已插入" + (kind === "image" ? "图片" : kind === "audio" ? "音频" : "视频"));
  }
}
