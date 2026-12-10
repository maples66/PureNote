import { useEffect, useMemo, useState } from "react";
import { Button, EmptyState, IconButton, Sheet } from "../../components";
import { calendarMonth, isTauri } from "../../ipc/client";
import type { CalendarDayDTO } from "../../ipc/types";
import { labelOf, useCategories } from "../useCategories";
import type { PageProps } from "../types";
import { useMediaQuery } from "../useMediaQuery";
import DayDots from "./DayDots";
import "../pages.css";

const WEEK = ["一", "二", "三", "四", "五", "六", "日"];
const pad = (n: number) => String(n).padStart(2, "0");
const chunk = <T,>(arr: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

/** 日历：月视图（真实公历）+ 每日本地数据库聚合的分类色点（最多 3 + N）与媒体标记。 */
export default function CalendarPage({ onNavigate }: PageProps) {
  const categories = useCategories();
  const today = new Date();
  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selected, setSelected] = useState<number | null>(today.getDate());
  const [dayMap, setDayMap] = useState<Record<string, CalendarDayDTO>>({});
  const available = isTauri();
  const isMobile = useMediaQuery("(max-width: 600px)");

  useEffect(() => {
    if (!available) return;
    const y = cursor.getFullYear();
    const m = cursor.getMonth() + 1;
    calendarMonth(y, m)
      .then((days) => {
        const map: Record<string, CalendarDayDTO> = {};
        for (const d of days) map[d.date] = d;
        setDayMap(map);
      })
      .catch(() => setDayMap({}));
  }, [cursor, available]);

  const cells = useMemo(() => {
    const y = cursor.getFullYear();
    const m = cursor.getMonth();
    const offset = (new Date(y, m, 1).getDay() + 6) % 7;
    const dim = new Date(y, m + 1, 0).getDate();
    const arr: (number | null)[] = [];
    for (let i = 0; i < offset; i++) arr.push(null);
    for (let d = 1; d <= dim; d++) arr.push(d);
    while (arr.length % 7 !== 0) arr.push(null);
    return arr;
  }, [cursor]);

  const isCurrentMonth =
    cursor.getFullYear() === today.getFullYear() && cursor.getMonth() === today.getMonth();
  const monthLabel = `${cursor.getFullYear()}年 ${cursor.getMonth() + 1}月`;

  const shiftMonth = (delta: number) => {
    setCursor((c) => new Date(c.getFullYear(), c.getMonth() + delta, 1));
    setSelected(null);
  };

  const dateKey = (d: number) => `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}-${pad(d)}`;

  return (
    <section className="sj-page sj-page--wide">
      <h1 className="sj-page-title">日历</h1>
      <p className="sj-page-sub">每一个点，都是曾经认真生活的痕迹。</p>

      <div className="sj-cal-head">
        <div className="sj-ed-datenav">
          <IconButton icon="chevron-left" label="上个月" onClick={() => shiftMonth(-1)} />
          <IconButton icon="chevron-right" label="下个月" onClick={() => shiftMonth(1)} />
        </div>
        <div className="sj-cal-month">{monthLabel}</div>
        <Button
          variant="ghost"
          onClick={() => {
            setCursor(new Date(today.getFullYear(), today.getMonth(), 1));
            setSelected(today.getDate());
          }}
        >
          回到今天
        </Button>
      </div>

      <div className="sj-cal-grid" role="grid" aria-label={`${monthLabel} 日历`}>
        <div className="sj-cal-row" role="row">
          {WEEK.map((w) => (
            <div key={w} className="sj-cal-weekday" role="columnheader">
              {w}
            </div>
          ))}
        </div>
        {chunk(cells, 7).map((row, ri) => (
          <div key={`r${ri}`} className="sj-cal-row" role="row">
            {row.map((d, ci) => {
              if (d === null) {
                return <div key={`e${ri}-${ci}`} role="gridcell" aria-hidden />;
              }
              const info = dayMap[dateKey(d)];
              const aria = `${dateKey(d)}${
                info
                  ? `，${info.dots.length + info.extra} 个分类${info.hasMedia ? "，含媒体" : ""}`
                  : "，无记录"
              }`;
              return (
                <button
                  key={d}
                  type="button"
                  role="gridcell"
                  aria-label={aria}
                  aria-selected={d === selected}
                  className={[
                    "sj-cal-day",
                    isCurrentMonth && d === today.getDate() ? "today" : "",
                    d === selected ? "selected" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => setSelected(d)}
                >
                  {d}
                  {info && <DayDots dots={info.dots} extra={info.extra} hasMedia={info.hasMedia} />}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {selected !== null &&
        (() => {
          const day = dayMap[dateKey(selected)];
          const dtitle = `${cursor.getMonth() + 1}月${selected}日${
            isCurrentMonth && selected === today.getDate() ? " · 今天" : ""
          }`;
          const body =
            available && day ? (
              <>
                {day.entries.length > 0 && (
                  <div className="sj-cal-entries">
                    {day.entries.map((en) => (
                      <button
                        key={en.id}
                        type="button"
                        className="sj-cal-entry"
                        onClick={() =>
                          onNavigate("write", { date: dateKey(selected), entryId: en.id })
                        }
                      >
                        <span className="sj-cal-entry__title">
                          {en.title && en.title.trim() ? en.title : "无题"}
                        </span>
                        {en.snippet && <span className="sj-cal-entry__snippet">{en.snippet}</span>}
                        <span className="sj-cal-entry__meta">
                          {en.mediaCount > 0 ? `${en.mediaCount} 个媒体` : "文字"}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="sj-detail-cats">
                  {day.dots.map((dot) => (
                    <span key={dot.key} className="sj-tl-meta">
                      <span className="sj-cat-dot" style={{ background: dot.color }} />
                      {labelOf(categories, dot.key)}
                    </span>
                  ))}
                  {day.extra > 0 && <span className="sj-note">＋{day.extra} 分类</span>}
                </div>
                <Button
                  variant="primary"
                  onClick={() =>
                    onNavigate("write", { date: dateKey(selected), category: day.dots[0]?.key })
                  }
                  style={{ marginTop: 12 }}
                >
                  打开这一天
                </Button>
              </>
            ) : (
              <EmptyState
                icon="calendar-days"
                title={available ? "这一天还没有记录" : "在应用内查看每日记录"}
                description={
                  available
                    ? "写下一篇，这里就会点亮。"
                    : "日历聚合依赖本机数据库，请在应用中使用。"
                }
                action={
                  <Button
                    variant="primary"
                    onClick={() => onNavigate("write", { date: dateKey(selected) })}
                  >
                    补记这一天
                  </Button>
                }
              />
            );
          if (isMobile) {
            return (
              <Sheet open onClose={() => setSelected(null)} title={dtitle}>
                {body}
              </Sheet>
            );
          }
          return (
            <div className="sj-cal-detail">
              <p className="sj-detail-title">{dtitle}</p>
              {body}
            </div>
          );
        })()}
    </section>
  );
}
