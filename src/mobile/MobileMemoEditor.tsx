import { useCallback, useEffect, useRef, useState } from "react";
import "prosemirror-view/style/prosemirror.css";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Button, Dialog, Icon, Sheet, useToast } from "../components";
import { EditorController, type EditorSnapshotView } from "../features/editor/controller";
import type { EditorApi } from "../features/editor/Editor";
import { docFromJson } from "../features/editor/serialize";
import {
  addMemoCategory,
  importImageBytes,
  importMediaBytes,
  isTauri,
  normalizeError,
  saveMemo,
} from "../ipc/client";
import type { MemoCategoryDTO, MemoDTO, SaveMemoInputDTO } from "../ipc/types";
import { FREQ_LABELS, type Freq } from "../features/memo/memoTime";
import MemoSchedule, { type ScheduleValue } from "../features/memo/MemoSchedule";
import CategoryColorPicker, { CATEGORY_DEFAULT_COLOR } from "../features/settings/CategoryColorPicker";
import MobileToolbar from "./MobileToolbar";
import { useKeyboardInset } from "./useKeyboardInset";
import { pushBackHandler } from "./backStack";
import "../features/memo/memo.css";
import "./mobile-memo.css";

function baseTitle(path: string): string {
  return (path.split(/[\\/]/).pop() ?? "").replace(/\.[^.]+$/, "");
}

export default function MobileMemoEditor({
  memo,
  categories,
  onBack,
  onPersisted,
  onCategoryAdded,
  onDelete,
}: {
  memo: MemoDTO;
  categories: MemoCategoryDTO[];
  onBack: () => void;
  onPersisted: (m: MemoDTO) => void;
  onCategoryAdded: (c: MemoCategoryDTO) => void;
  onDelete: (m: MemoDTO) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<EditorController | null>(null);
  const apiRef = useRef<EditorApi | null>(null);
  const toast = useToast();
  const kb = useKeyboardInset();

  const [title, setTitle] = useState(memo.title ?? "");
  const [categoryKey, setCategoryKey] = useState<string | null>(memo.categoryKey);
  const [fav, setFav] = useState(memo.fav);
  const [pin, setPin] = useState(memo.pin);
  const [freq, setFreq] = useState<Freq>(memo.freq);
  const [snap, setSnap] = useState<EditorSnapshotView | null>(null);
  const [catSheet, setCatSheet] = useState(false);
  const [schedOpen, setSchedOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newCat, setNewCat] = useState("");
  const [newColor, setNewColor] = useState(CATEGORY_DEFAULT_COLOR);

  const titleRef = useRef(title);
  const onPersistedRef = useRef(onPersisted);
  useEffect(() => {
    onPersistedRef.current = onPersisted;
  }, [onPersisted]);

  // 键盘弹起时隐藏底部 Tab，消除工具栏与键盘之间的大片空白（与写日记一致）。
  useEffect(() => {
    const el = document.documentElement;
    if (kb > 0) el.classList.add("sj-kb-open");
    else el.classList.remove("sj-kb-open");
    return () => el.classList.remove("sj-kb-open");
  }, [kb]);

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

  // 与 PC 端一致：memo 被外部更新（如列表勾选完成/保存）时同步 metaRef。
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
        manualSave: true,
        onPersist: (input) => persist(input),
        getTitle: () => titleRef.current,
        onFiles: async (files) => {
          for (const f of files) {
            const type = f.type || "";
            if (type.startsWith("image/")) void importImage(f);
            else if (type.startsWith("audio/") || type.startsWith("video/"))
              void importMediaFileInto(type.startsWith("audio/") ? "audio" : "video", f);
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
    const api: EditorApi = {
      remove: async () => true,
      currentId: () => metaRef.current.id,
      getSnapshot: () => ctrl.getSnapshot(),
      subscribe: (fn) => ctrl.subscribe(fn),
      saveNow: async () => {
        ctrl.touch();
        await ctrl.flushNow();
      },
      undo: () => ctrl.doUndo(),
      redo: () => ctrl.doRedo(),
      insertMedia: (kind) => void mediaByKind(kind),
      importMediaFromFile: (kind, file) => (kind === "image" ? importImage(file) : importMediaFileInto(kind, file)),
      insertHr: () => ctrl.insertHr(),
      setParagraph: () => ctrl.setParagraph(),
      setHeading: (l) => ctrl.setHeading(l),
      toggleBlockquote: () => ctrl.toggleBlockquote(),
      toggleList: (o) => ctrl.toggleList(o),
      toggleTaskList: () => ctrl.toggleTaskList(),
      toggleCode: () => ctrl.toggleCode(),
      clearMarks: () => ctrl.clearMarks(),
      toggleMark: (n) => ctrl.toggleMark(n),
      toggleColor: (c) => ctrl.toggleColor(c),
      setLink: (h) => ctrl.setLink(h),
      removeLink: () => ctrl.removeLink(),
      selectionText: () => ctrl.selectionText(),
      currentLink: () => ctrl.currentLink(),
      toggleReading: () => ctrl.setReading(!ctrl.getSnapshot().reading),
    };
    apiRef.current = api;
    return () => {
      disposed = true;
      const c = ctrlRef.current;
      if (c) {
        void c.flushNow();
        c.destroy();
      }
      ctrlRef.current = null;
      apiRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memo.id, persist]);

  // 系统返回：先关弹层，其次返回列表（先 flush 保存）。
  useEffect(() => {
    return pushBackHandler(() => {
      void ctrlRef.current?.flushNow();
      onBack();
      return true;
    });
  }, [onBack]);

  const curCat = categories.find((c) => c.key === categoryKey) ?? null;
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
    setCatSheet(false);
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
  const backToList = async () => {
    try {
      await apiRef.current?.saveNow();
    } catch {
      /* 保存失败仍返回，卸载有兜底 */
    }
    onBack();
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
      toast("已新增分类", "success");
    } catch (e) {
      toast(normalizeError(e).message || "新增失败", "error");
    }
  };

  return (
    <div className="sj-mme">
      <div className="sj-mme-bar">
        <button type="button" className="sj-mme-back" aria-label="返回列表" onClick={() => void backToList()}>
          <Icon name="chevron-left" size={24} />
        </button>
        <button type="button" className="sj-mme-cat" onClick={() => setCatSheet(true)}>
          <span className="sj-cat-dot" style={{ background: curCat?.color ?? "var(--sj-ink-3)" }} />
          <span>{curCat?.label ?? "未分类"}</span>
          <Icon name="chevron-down" size={14} />
        </button>
        <button type="button" className="sj-mme-freq" onClick={() => setSchedOpen(true)}>
          <Icon name="clock" size={15} />
          {FREQ_LABELS[freq] ?? "不设重复"}
        </button>
        <div className="sj-mme-spacer" />
        <button type="button" className={"sj-mme-ic" + (pin ? " on" : "")} aria-label={pin ? "取消置顶" : "置顶"} onClick={togglePin}>
          <Icon name="arrow-up" size={20} />
        </button>
        <button type="button" className={"sj-mme-ic" + (fav ? " on" : "")} aria-label={fav ? "取消收藏" : "收藏"} onClick={toggleFav}>
          <Icon name="bookmark" size={20} />
        </button>
      </div>

      <input className="sj-mme-title" placeholder="标题" value={title} onChange={(e) => changeTitle(e.target.value)} />

      <div className="sj-mme-main">
        <div className="sj-mme-body sj-doc" ref={hostRef} />
      </div>

      <MobileToolbar
        apiRef={apiRef}
        keyboardInset={kb}
        saveState={snap?.saveState ?? "idle"}
        onSave={() => void apiRef.current?.saveNow()}
        onDelete={() => setDeleteOpen(true)}
      />

      <Sheet open={catSheet} onClose={() => setCatSheet(false)} title="选择分类">
        <div className="sj-m-catlist">
          <button type="button" className={"sj-m-catopt" + (categoryKey === null ? " is-active" : "")} onClick={() => pickCat(null)}>
            <span className="sj-cat-dot" style={{ background: "var(--sj-ink-3)" }} />
            <span>未分类</span>
          </button>
          {categories.map((c) => (
            <button
              key={c.key}
              type="button"
              className={"sj-m-catopt" + (c.key === categoryKey ? " is-active" : "")}
              onClick={() => pickCat(c.key)}
            >
              <span className="sj-cat-dot" style={{ background: c.color }} />
              <span>{c.label}</span>
            </button>
          ))}
          <button type="button" className="sj-m-catopt" onClick={() => { setCatSheet(false); setAddOpen(true); }}>
            <Icon name="plus" size={18} />
            <span>新增分类</span>
          </button>
        </div>
      </Sheet>

      <MemoSchedule memo={memo} open={schedOpen} onClose={() => setSchedOpen(false)} onApply={applySchedule} />

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="新增备忘录分类"
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void submitNewCat()}>添加</Button>
          </>
        }
      >
        <div className="sj-sched">
          <input className="sj-sched-input" placeholder="分类名称" value={newCat} onChange={(e) => setNewCat(e.target.value)} />
          <CategoryColorPicker value={newColor} onChange={setNewColor} />
        </div>
      </Dialog>

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="删除这条便签？"
        description="将把该便签移入回收站，可在回收站恢复。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>取消</Button>
            <Button variant="destructive" onClick={() => { setDeleteOpen(false); onDelete(memo); }}>删除</Button>
          </>
        }
      />
    </div>
  );

  async function mediaByKind(kind: "image" | "audio" | "video") {
    if (!isTauri()) {
      toast("媒体导入需在应用内使用", "error");
      return;
    }
    try {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.accept = kind === "image" ? "image/*" : kind === "audio" ? "audio/*" : "video/*";
      inp.onchange = () => {
        const f = inp.files?.[0];
        if (!f) return;
        if (kind === "image") void importImage(f);
        else void importMediaFileInto(kind, f);
      };
      inp.click();
    } catch (e) {
      toast(normalizeError(e).message || "媒体导入失败", "error");
    }
  }
  async function importImage(f: File) {
    if (!isTauri()) return;
    try {
      const buf = Array.from(new Uint8Array(await f.arrayBuffer()));
      const asset = await importImageBytes(buf);
      ctrlRef.current?.insertMedia("image", { mediaId: asset.id, src: convertFileSrc(asset.path), alt: "" });
    } catch (e) {
      toast(normalizeError(e).message || "图片导入失败", "error");
    }
  }
  async function importMediaFileInto(kind: "audio" | "video", f: File) {
    if (!isTauri()) return;
    try {
      const buf = Array.from(new Uint8Array(await f.arrayBuffer()));
      const asset = await importMediaBytes(kind, f.name, buf);
      const src = convertFileSrc(asset.path);
      if (kind === "audio") ctrlRef.current?.insertMedia("audio", { mediaId: asset.id, src, title: baseTitle(f.name), artist: "", cover: "" });
      else ctrlRef.current?.insertMedia("video", { mediaId: asset.id, src, poster: "" });
    } catch (e) {
      toast(normalizeError(e).message || "媒体导入失败", "error");
    }
  }
}
