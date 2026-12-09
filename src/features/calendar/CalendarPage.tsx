import { useEffect, useMemo, useState } from "react";
import { Button, EmptyState, IconButton, Sheet } from "../../components";
import { calendarMonth, isTauri } from "../../ipc/client";
import type { CalendarDayDTO } from "../../ipc/types";
import type { PageProps } from "../types";
import { useMediaQuery } from "../useMediaQuery";
import DayDots from "./DayDots";
import "../pages.css";

const WEEK = ["一", "二", "三", "四", "五", "六", "日"];
const pad = (n: number) => String(n).padStart(2, "0");

/** 日历：月视图（真实公历）+ 每日本地数据库聚合的分类色点（最多 3 + N）与媒体标记。 */
export default function CalendarPage({ onNavigate }: PageProps) {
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
        {WEEK.map((w) => (
          <div key={w} className="sj-cal-weekday">
            {w}
          </div>
        ))}
        {cells.map((d, i) =>
          d === null ? (
            <div key={`b${i}`} />
          ) : (
            <button
              key={d}
              type="button"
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
              {dayMap[dateKey(d)] && (
                <DayDots
                  dots={dayMap[dateKey(d)]!.dots}
                  extra={dayMap[dateKey(d)]!.extra}
                  hasMedia={dayMap[dateKey(d)]!.hasMedia}
                />
              )}
            </button>
          ),
        )}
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
                <div className="sj-detail-cats">
                  {day.dots.map((dot) => (
                    <span key={dot.key} className="sj-tl-meta">
                      <span className="sj-cat-dot" style={{ background: dot.color }} />
                      {dot.key}
                    </span>
                  ))}
                  {day.extra > 0 && <span className="sj-note">＋{day.extra} 分类</span>}
                </div>
                <Button
                  variant="primary"
                  onClick={() => onNavigate("write")}
                  style={{ marginTop: 12 }}
                >
                  打开今天的日记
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
                  <Button variant="primary" onClick={() => onNavigate("write")}>
                    补记一篇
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
