import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Icon, IconButton, Popover, PopoverItem, useToast } from "../../components";
import { useDismiss } from "../../components/useDismiss";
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
import Editor, { type EditorApi } from "./Editor";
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
  // #1：题记仅在「设置开启」且「头部宽度不足以同时容纳 日期+题记+分类」时自动隐藏；
  // 不再因正文聚焦 / 窗口偏矮而隐藏。
  const [epiFits, setEpiFits] = useState(true);
  const headRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const catRef = useRef<HTMLDivElement>(null);
  // #3：点击日期展开小日历，可跳转任意一天写日记。
  const [calOpen, setCalOpen] = useState(false);
  const [calCursor, setCalCursor] = useState(() => {
    const dt = new Date();
    return new Date(dt.getFullYear(), dt.getMonth(), 1);
  });
  const pickRef = useRef<HTMLDivElement>(null);
  useDismiss(calOpen, () => setCalOpen(false), pickRef);
  const showEpigraph = settings.epigraph && epiFits;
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

  // #1：测量头部可用宽度，判断题记是否放得下（题记至少留 200px）。
  useEffect(() => {
    const el = headRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const headW = el.clientWidth;
      const navW = navRef.current?.offsetWidth ?? 0;
      const catW = catRef.current?.offsetWidth ?? 0;
      if (headW === 0 && navW === 0) return; // jsdom/未布局：保持当前值
      setEpiFits(headW - navW - catW - 32 >= 200);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [dateLabel]);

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

  const refreshCounts = () => {
    loadCounts().then(setCounts);
  };

  const pickCategory = (c: CategoryDef) => {
    touched.current = true;
    setCategory(c);
    setRemoved(false);
  };

  // 悬停分类按钮时，滚轮快速切换分类（带节流，避免一次滚动跳多档）。
  const wheelLock = useRef(0);
  const cycleCategory = (dir: number) => {
    if (categories.length < 2) return;
    const now = Date.now();
    if (now - wheelLock.current < 140) return;
    wheelLock.current = now;
    const idx = Math.max(
      0,
      categories.findIndex((c) => c.key === category.key),
    );
    const next = categories[(idx + dir + categories.length) % categories.length];
    if (next) pickCategory(next);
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
      <div className="sj-ed-head" ref={headRef}>
        <div className="sj-ed-datenav" ref={navRef}>
          <IconButton
            icon="chevron-left"
            label="前一天"
            onClick={() => setDate(shiftDay(isoDate, -1))}
          />
          <div className="sj-ed-datepick" ref={pickRef}>
            <button
              type="button"
              className="sj-ed-datebtn"
              aria-haspopup="dialog"
              aria-expanded={calOpen}
              onClick={() => {
                const dt = parseIso(isoDate);
                setCalCursor(new Date(dt.getFullYear(), dt.getMonth(), 1));
                setCalOpen((o) => !o);
              }}
            >
              {dateLabel}
            </button>
            {calOpen &&
              (() => {
                const cy = calCursor.getFullYear();
                const cm = calCursor.getMonth();
                const off = (new Date(cy, cm, 1).getDay() + 6) % 7;
                const dim = new Date(cy, cm + 1, 0).getDate();
                const cells: (number | null)[] = [];
                for (let i = 0; i < off; i++) cells.push(null);
                for (let d = 1; d <= dim; d++) cells.push(d);
                while (cells.length % 7 !== 0) cells.push(null);
                const WD = ["一", "二", "三", "四", "五", "六", "日"];
                const now = new Date();
                const pick = (d: number) => {
                  setDate(`${cy}-${pad(cm + 1)}-${pad(d)}`);
                  setCalOpen(false);
                };
                return (
                  <div className="sj-datepick__panel" role="dialog" aria-label="选择日期">
                    <div className="sj-datepick__head">
                      <IconButton
                        icon="chevron-left"
                        label="上个月"
                        onClick={() => setCalCursor(new Date(cy, cm - 1, 1))}
                      />
                      <span className="sj-datepick__month">
                        {cy}年{cm + 1}月
                      </span>
                      <IconButton
                        icon="chevron-right"
                        label="下个月"
                        onClick={() => setCalCursor(new Date(cy, cm + 1, 1))}
                      />
                    </div>
                    <div className="sj-datepick__grid">
                      {WD.map((w) => (
                        <span key={w} className="sj-datepick__wd">
                          {w}
                        </span>
                      ))}
                      {cells.map((d, i) =>
                        d === null ? (
                          <span
                            key={`e${i}`}
                            className="sj-datepick__cell sj-datepick__cell--empty"
                          />
                        ) : (
                          <button
                            key={d}
                            type="button"
                            className={[
                              "sj-datepick__cell",
                              isoDate === `${cy}-${pad(cm + 1)}-${pad(d)}` ? "sel" : "",
                              now.getFullYear() === cy &&
                              now.getMonth() === cm &&
                              now.getDate() === d
                                ? "today"
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            onClick={() => pick(d)}
                          >
                            {d}
                          </button>
                        ),
                      )}
                    </div>
                    <button
                      type="button"
                      className="sj-datepick__today"
                      onClick={() => {
                        setDate(isoOf(new Date()));
                        setCalOpen(false);
                      }}
                    >
                      回到今天
                    </button>
                  </div>
                );
              })()}
          </div>
          <IconButton
            icon="chevron-right"
            label="后一天"
            onClick={() => setDate(shiftDay(isoDate, 1))}
          />
          {isoDate !== isoOf(new Date()) && (
            <button type="button" className="sj-cat-del" onClick={() => setDate(isoOf(new Date()))}>
              回到今天
            </button>
          )}
        </div>
        {showEpigraph && (
          <p className="sj-ed-epigraph" aria-hidden="true">
            {PHRASES[phraseIdx]}
          </p>
        )}
        <div
          className="sj-ed-cat"
          ref={catRef}
          onWheel={(e) => {
            if (e.deltaY !== 0) cycleCategory(e.deltaY > 0 ? 1 : -1);
          }}
        >
          <Popover
            label="选择分类"
            trigger={
              <span className="sj-ed-cat-trigger">
                <span className="sj-cat-dot" style={{ background: category.color }} />
                <span className="sj-ed-cat-label">{category.label}</span>
              </span>
            }
          >
            {categories.map((c) => (
              <PopoverItem key={c.key} icon={c.icon} onClick={() => pickCategory(c)}>
                <span className="sj-cat-dot" style={{ background: c.color }} />
                {c.label}
                {(counts[c.key] ?? 0) > 0 && <span className="sj-cat-has">已有</span>}
              </PopoverItem>
            ))}
          </Popover>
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

      <div className="sj-ed-main">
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
      </div>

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
