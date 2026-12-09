import { useMemo, useState } from "react";
import { Button, EmptyState, IconButton } from "../../components";
import type { PageProps } from "../types";
import "../pages.css";

const WEEK = ["一", "二", "三", "四", "五", "六", "日"];

/** 日历骨架：月视图（真实公历）+ 今/选中标记。分类色点与详情待 M2 接入。 */
export default function CalendarPage({ onNavigate }: PageProps) {
  const today = new Date();
  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selected, setSelected] = useState<number | null>(today.getDate());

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
            </button>
          ),
        )}
      </div>

      {selected !== null && (
        <div className="sj-cal-detail">
          <p className="sj-detail-title">
            {cursor.getMonth() + 1}月{selected}日
            {isCurrentMonth && selected === today.getDate() ? " · 今天" : ""}
          </p>
          <EmptyState
            icon="calendar-days"
            title="这一天还没有记录"
            description="日记与分类色点将在接入本地数据库后显示。"
            action={
              <Button variant="primary" onClick={() => onNavigate("write")}>
                补记一篇
              </Button>
            }
          />
        </div>
      )}
    </section>
  );
}
