import { useEffect, useRef, useState, type TouchEvent } from "react";
import { Button, Dialog, Icon, Sheet, useToast } from "../components";
import Editor, { type EditorApi } from "../features/editor/Editor";
import type { EditorSnapshotView } from "../features/editor/controller";
import { todayCategoryCounts } from "../ipc/client";
import { labelOf, useCategories } from "../features/useCategories";
import type { CategoryDef, PageProps } from "../features/types";
import MobileToolbar from "./MobileToolbar";
import { useKeyboardInset } from "./useKeyboardInset";
import "./mobile-editor.css";

const pad = (n: number) => String(n).padStart(2, "0");
const WD = ["一", "二", "三", "四", "五", "六", "日"];
function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function isoOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function shiftDate(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + delta);
  return isoOf(d);
}
function dim(y: number, m: number): number {
  return new Date(y, m, 0).getDate();
}
function catColor(cats: CategoryDef[], key: string): string {
  return cats.find((c) => c.key === key)?.color ?? "var(--sj-cat-custom)";
}

/** 移动端全屏编辑器：路由驱动的日期/分类、手动保存、底部工具栏、横滑切日期。 */
export default function MobileEditor(props: PageProps) {
  const categories = useCategories();
  const route = props.route;
  const [date, setDate] = useState(route?.date ?? todayIso());
  const [cat, setCat] = useState<string>(route?.category ?? categories[0]?.key ?? "life");
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [snap, setSnap] = useState<EditorSnapshotView | null>(null);
  const [catSheet, setCatSheet] = useState(false);
  const [dateSheet, setDateSheet] = useState(false);
  const [cursor, setCursor] = useState(() => {
    const d = new Date(`${date}T00:00:00`);
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const apiRef = useRef<EditorApi | null>(null);
  const kb = useKeyboardInset();
  const toast = useToast();
  const [deleteOpen, setDeleteOpen] = useState(false);

  const reloadCounts = () => {
    todayCategoryCounts(date)
      .then((list) => {
        const m: Record<string, number> = {};
        for (const c of list) m[c.key] = c.count;
        setCounts(m);
      })
      .catch(() => setCounts({}));
  };
  useEffect(reloadCounts, [date]);

  // 外部导航（时光轴/日历/搜索）指定日期或分类时同步。
  useEffect(() => {
    if (route?.date) setDate(route.date);
  }, [route?.date]);
  useEffect(() => {
    if (route?.category) setCat(route.category);
  }, [route?.category]);

  // 键盘弹起时隐藏底部 Tab，消除工具栏与键盘之间的空白。
  useEffect(() => {
    const el = document.documentElement;
    if (kb > 0) el.classList.add("sj-kb-open");
    else el.classList.remove("sj-kb-open");
    return () => el.classList.remove("sj-kb-open");
  }, [kb]);

  // 左右滑动切换日期（快速大幅横滑，避开正文选择/纵向滚动）。
  const touchRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    if (t) touchRef.current = { x: t.clientX, y: t.clientY, t: Date.now() };
  };
  const onTouchEnd = (e: TouchEvent) => {
    const s = touchRef.current;
    touchRef.current = null;
    if (!s) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    const dt = Date.now() - s.t;
    if (dt < 450 && Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy) * 1.8) {
      changeDate(shiftDate(date, dx < 0 ? 1 : -1));
    }
  };

  // 手动保存：切日期/切分类前显式保存当前条目（卸载也会兜底 flush）。
  const saveNow = () => void apiRef.current?.saveNow();
  const doDelete = async () => {
    const ok = await apiRef.current?.remove();
    setDeleteOpen(false);
    if (ok) {
      toast("已删除本篇", "success");
      reloadCounts();
      setSnap(null);
    }
  };
  const changeDate = (iso: string) => {
    saveNow();
    setDate(iso);
    setSnap(null);
  };
  const changeCat = (key: string) => {
    saveNow();
    setCat(key);
    setCatSheet(false);
    setSnap(null);
  };

  const has = (counts[cat] ?? 0) > 0;
  const saveState = snap?.saveState ?? "idle";

  const openDatePicker = () => {
    const d = new Date(`${date}T00:00:00`);
    setCursor(new Date(d.getFullYear(), d.getMonth(), 1));
    setDateSheet(true);
  };

  // 月历网格（周一起始）
  const cy = cursor.getFullYear();
  const cm = cursor.getMonth();
  const offset = (new Date(cy, cm, 1).getDay() + 6) % 7;
  const monthDays = dim(cy, cm + 1);
  const cells: (number | null)[] = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  for (let d = 1; d <= monthDays; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  const today = todayIso();

  return (
    <div className="sj-m-editor">
      <div className="sj-m-ed-bar">
        <div className="sj-m-ed-date">
          <button
            type="button"
            className="sj-m-ed-arrow"
            aria-label="前一天"
            onClick={() => changeDate(shiftDate(date, -1))}
          >
            <Icon name="chevron-left" size={22} />
          </button>
          <button
            type="button"
            className="sj-m-ed-datebtn"
            aria-haspopup="dialog"
            onClick={openDatePicker}
          >
            <span>{date}</span>
            <Icon name="calendar-days" size={16} />
          </button>
          <button
            type="button"
            className="sj-m-ed-arrow"
            aria-label="后一天"
            onClick={() => changeDate(shiftDate(date, 1))}
          >
            <Icon name="chevron-right" size={22} />
          </button>
        </div>

        <div className="sj-m-ed-right">
          <button type="button" className="sj-m-ed-cat" onClick={() => setCatSheet(true)}>
            <span className="sj-cat-dot" style={{ background: catColor(categories, cat) }} />
            <span className="sj-m-ed-catname">{labelOf(categories, cat)}</span>
            {has && (
              <span className="sj-m-ed-has" title="该分类已有内容">
                <Icon name="check" size={14} />
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="sj-m-ed-main" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <Editor
          date={date}
          categoryKey={cat}
          apiRef={apiRef}
          onSaved={reloadCounts}
          onSnapshot={setSnap}
          manualSave
        />
      </div>

      <MobileToolbar
        apiRef={apiRef}
        keyboardInset={kb}
        saveState={saveState}
        onSave={saveNow}
        onDelete={() => setDeleteOpen(true)}
      />

      <Sheet open={catSheet} onClose={() => setCatSheet(false)} title="选择分类">
        <div className="sj-m-catlist">
          {categories.map((c) => (
            <button
              key={c.key}
              type="button"
              className={"sj-m-catopt" + (c.key === cat ? " is-active" : "")}
              onClick={() => changeCat(c.key)}
            >
              <span className="sj-cat-dot" style={{ background: c.color }} />
              <span>{labelOf(categories, c.key)}</span>
              {(counts[c.key] ?? 0) > 0 && (
                <span className="sj-m-ed-has">
                  <Icon name="check" size={14} /> {counts[c.key]}
                </span>
              )}
            </button>
          ))}
        </div>
      </Sheet>

      <Sheet open={dateSheet} onClose={() => setDateSheet(false)} title="选择日期">
        <div className="sj-mdp">
          <div className="sj-mdp-head">
            <button
              type="button"
              aria-label="上个月"
              onClick={() => setCursor(new Date(cy, cm - 1, 1))}
            >
              <Icon name="chevron-left" size={20} />
            </button>
            <strong>
              {cy} 年 {cm + 1} 月
            </strong>
            <button
              type="button"
              aria-label="下个月"
              onClick={() => setCursor(new Date(cy, cm + 1, 1))}
            >
              <Icon name="chevron-right" size={20} />
            </button>
          </div>
          <div className="sj-mdp-week">
            {WD.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="sj-mdp-grid">
            {cells.map((d, i) => {
              if (d === null) return <span key={i} className="sj-mdp-cell is-empty" />;
              const iso = `${cy}-${pad(cm + 1)}-${pad(d)}`;
              const cls =
                "sj-mdp-cell" +
                (iso === date ? " is-sel" : "") +
                (iso === today ? " is-today" : "");
              return (
                <button
                  key={i}
                  type="button"
                  className={cls}
                  onClick={() => {
                    changeDate(iso);
                    setDateSheet(false);
                  }}
                >
                  {d}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="sj-mdp-today"
            onClick={() => {
              changeDate(today);
              setDateSheet(false);
            }}
          >
            回到今天
          </button>
        </div>
      </Sheet>

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="删除这篇日记？"
        description="将把本篇移入回收站，可在回收站恢复。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
              取消
            </Button>
            <Button variant="destructive" onClick={() => void doDelete()}>
              删除
            </Button>
          </>
        }
      />
    </div>
  );
}
