import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Icon, IconButton, Popover, PopoverItem, useToast } from "../../components";
import {
  exportEntryDocument,
  isTauri,
  listDrafts,
  normalizeError,
  pickExportPath,
  todayCategoryCounts,
} from "../../ipc/client";
import { setSettings, useSettings } from "../../settings/store";
import { useCategories } from "../useCategories";
import type { CategoryDef, PageProps } from "../types";
import { useMediaQuery } from "../useMediaQuery";
import Editor, { type EditorApi } from "./Editor";
import { epigraphVisible } from "./epigraph";
import "../pages.css";
import "./editor.css";

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
const PHRASES = ["把日子写成自己的诗", "慢慢写，比较快", "日常即永恒", "留一点空白给明天"];

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (dt: Date) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
const parseIso = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
};
const shiftDay = (s: string, delta: number) => {
  const dt = parseIso(s);
  dt.setDate(dt.getDate() + delta);
  return isoOf(dt);
};

/** 首页编辑器：头部（日期/分类/更多）+ 可关闭题记 + 真实 ProseMirror 编辑区。 */
export default function EditorPage(props: PageProps) {
  const toast = useToast();
  const settings = useSettings();
  // 题记策略（design-spec §5.1）：默认显示；窗口高度 <650px 或正文聚焦时自动折叠；不改变设置项本身。
  const narrowHeight = useMediaQuery("(max-height: 649px)");
  const [bodyFocused, setBodyFocused] = useState(false);
  const showEpigraph = epigraphVisible(settings.epigraph, narrowHeight, bodyFocused);
  const categories = useCategories();
  const [date, setDate] = useState(props.route?.date ?? isoOf(new Date()));
  const [category, setCategory] = useState<CategoryDef>(
    categories.find((c) => c.key === props.route?.category) ?? categories[1] ?? categories[0]!,
  );
  const [phraseIdx, setPhraseIdx] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [removed, setRemoved] = useState(false); // 已删除本篇，等待重新起笔
  const apiRef = useRef<EditorApi | null>(null);
  const touched = useRef(false); // 用户是否手动选过分类

  const isoDate = date;
  const d = parseIso(isoDate);
  const dateLabel = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 · 星期${WEEK[d.getDay()] ?? ""}`;

  // 外部导航（时间轴/搜索/日历）指定日期或分类时同步。
  useEffect(() => {
    if (props.route?.date) setDate(props.route.date);
    if (props.route?.category) {
      const c = categories.find((x) => x.key === props.route?.category);
      if (c) {
        setCategory(c);
        touched.current = true;
      }
    }
  }, [props.route?.date, props.route?.category, categories]);

  const loadCounts = () => {
    if (!isTauri()) return Promise.resolve<Record<string, number>>({});
    return todayCategoryCounts(isoDate)
      .then((list) => {
        const m: Record<string, number> = {};
        for (const c of list) m[c.key] = c.count;
        return m;
      })
      .catch(() => ({}) as Record<string, number>);
  };

  // 初次进入：默认落在"今天已有日记"的分类（否则生活），避免空分类被误建。
  useEffect(() => {
    loadCounts().then((m) => {
      setCounts(m);
      if (!touched.current) {
        const existing = categories.find((c) => (m[c.key] ?? 0) > 0);
        if (existing) setCategory(existing);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isoDate]);

  // F8：启动时若有今日未保存草稿，主动切到该分类并提示恢复。
  useEffect(() => {
    if (!isTauri()) return;
    listDrafts()
      .then((keys) => {
        const mine = keys.find((k) => k.startsWith(`${isoDate}:`));
        if (!mine) return;
        const catKey = mine.slice(isoDate.length + 1);
        const c = categories.find((x) => x.key === catKey);
        if (c && !touched.current && c.key !== category.key) {
          touched.current = true;
          setCategory(c);
          setRemoved(false);
          toast(`检测到未保存草稿，已切换到「${c.label}」`);
        }
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isoDate, categories]);

  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      if ((e.target as Element | null)?.closest?.(".sj-pm")) setBodyFocused(true);
    };
    const onFocusOut = (e: FocusEvent) => {
      const t = e.relatedTarget as Element | null;
      if (!t?.closest?.(".sj-pm")) setBodyFocused(false);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  const refreshCounts = () => {
    loadCounts().then(setCounts);
  };

  const pickCategory = (c: CategoryDef) => {
    touched.current = true;
    setCategory(c);
    setRemoved(false);
  };

  const confirmDelete = async () => {
    setDeleting(true);
    try {
      const deleted = await apiRef.current?.remove();
      if (deleted) {
        setRemoved(true);
        refreshCounts();
        toast("已移入回收站（30 天内可恢复）");
      } else {
        toast("本篇尚无内容，无需删除");
      }
    } catch {
      toast("删除失败", "error");
    } finally {
      setDeleting(false);
      setDeleteOpen(false);
    }
  };

  const doExport = async (format: "md" | "txt") => {
    if (!isTauri()) {
      toast("单篇导出需在桌面端运行（npm run tauri dev）", "error");
      return;
    }
    const id = apiRef.current?.currentId();
    if (!id) {
      toast("本篇尚未保存，无法导出");
      return;
    }
    try {
      const path = await pickExportPath(`${isoDate}-${category.key}.${format}`);
      if (!path) return; // 取消
      await exportEntryDocument(id, path, format);
      toast(`已导出最近保存的版本：${path}`, "success");
    } catch (e) {
      toast(`导出失败：${normalizeError(e).message}`, "error");
    }
  };

  return (
    <section className="sj-page sj-page--editor">
      <div className="sj-ed-head">
        <div className="sj-ed-datenav">
          <IconButton icon="chevron-left" label="前一天" onClick={() => setDate(shiftDay(isoDate, -1))} />
          <span>{dateLabel}</span>
          <IconButton icon="chevron-right" label="后一天" onClick={() => setDate(shiftDay(isoDate, 1))} />
          {isoDate !== isoOf(new Date()) && (
            <button type="button" className="sj-cat-del" onClick={() => setDate(isoOf(new Date()))}>
              回到今天
            </button>
          )}
        </div>
        <div className="sj-ed-cat">
          <Popover
            label="选择分类"
            trigger={<span className="sj-cat-dot" style={{ background: category.color }} />}
          >
            {categories.map((c) => (
              <PopoverItem key={c.key} icon={c.icon} onClick={() => pickCategory(c)}>
                <span className="sj-cat-dot" style={{ background: c.color }} />
                {c.label}
                {(counts[c.key] ?? 0) > 0 && <span className="sj-cat-has">已有</span>}
              </PopoverItem>
            ))}
          </Popover>
          <span className="sj-ed-cat-label">{category.label}</span>
          <Popover label="更多操作" trigger={<Icon name="more-horizontal" size={20} />}>
            <PopoverItem icon="pen-line" onClick={() => setSettings({ epigraph: !showEpigraph })}>
              {showEpigraph ? "关闭题记" : "显示题记"}
            </PopoverItem>
            <PopoverItem
              icon="book-open"
              onClick={() => setPhraseIdx((i) => (i + 1) % PHRASES.length)}
            >
              换一句题记
            </PopoverItem>
            <PopoverItem icon="file-text" onClick={() => doExport("md")}>
              导出为 Markdown
            </PopoverItem>
            <PopoverItem icon="download" onClick={() => doExport("txt")}>
              导出为 TXT
            </PopoverItem>
            <PopoverItem icon="trash" tone="danger" onClick={() => setDeleteOpen(true)}>
              删除本篇
            </PopoverItem>
          </Popover>
        </div>
      </div>

      {showEpigraph && <p className="sj-ed-epigraph">{PHRASES[phraseIdx]}</p>}

      {removed ? (
        <div className="sj-ed-removed">
          <p>本篇已移入回收站。</p>
          <Button variant="primary" onClick={() => setRemoved(false)}>
            重新起笔
          </Button>
        </div>
      ) : (
        <Editor
          key={`${isoDate}:${category.key}:${removed ? "new" : "cur"}`}
          date={isoDate}
          categoryKey={category.key}
          createOnMount={removed}
          apiRef={apiRef}
          onSaved={refreshCounts}
        />
      )}

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="删除本篇日记？"
        description="删除后会进入回收站，保留 30 天；之后可恢复或彻底删除。"
        footer={
          <>
            <Button onClick={() => setDeleteOpen(false)}>取消</Button>
            <Button variant="destructive" loading={deleting} onClick={confirmDelete}>
              删除
            </Button>
          </>
        }
      />
    </section>
  );
}
