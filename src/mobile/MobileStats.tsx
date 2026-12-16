import { useEffect, useState } from "react";
import { calendarMonth, monthStats } from "../ipc/client";
import type { CalendarDayDTO } from "../ipc/types";
import { useToast } from "../components";
import { useCategories } from "../features/useCategories";
import type { PageProps } from "../features/types";
import "./mobile-stats.css";

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function fmtWords(n: number) {
  return n >= 10000 ? `${(n / 10000).toFixed(1)}万` : String(n);
}

/** 移动端统计：本月概览 + 分类分布 + 连续天数，数据来自真实接口。 */
export default function MobileStats(_p: PageProps) {
  const toast = useToast();
  const categories = useCategories();
  const [days, setDays] = useState<CalendarDayDTO[]>([]);
  const [totals, setTotals] = useState({ entries: 0, words: 0 });

  useEffect(() => {
    let on = true;
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth() + 1;
    Promise.all([calendarMonth(y, m), monthStats(y, m)])
      .then(([d, ms]) => {
        if (!on) return;
        setDays(d);
        setTotals({ entries: ms.entriesCount, words: ms.totalWords });
      })
      .catch(() => on && toast("统计加载失败", "error"));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const withData = new Set(
    days.filter((d) => d.entries.length > 0 || d.extra > 0).map((d) => d.date),
  );

  let streak = 0;
  const cur = new Date();
  if (!withData.has(ymd(cur))) cur.setDate(cur.getDate() - 1);
  while (withData.has(ymd(cur))) {
    streak++;
    cur.setDate(cur.getDate() - 1);
  }

  const catCounts: Record<string, number> = {};
  days.forEach((d) =>
    d.entries.forEach((e) => {
      catCounts[e.categoryKey] = (catCounts[e.categoryKey] || 0) + 1;
    }),
  );
  const ranked = Object.entries(catCounts).sort((a, b) => b[1] - a[1]);
  const maxCat = ranked[0]?.[1] ?? 1;

  return (
    <div className="sj-m-stats">
      <h2 className="sj-m-subhead">统计</h2>

      <div className="sj-m-stats-grid">
        <div className="sj-m-stat-card">
          <span className="sj-m-stat-num">{totals.entries}</span>
          <span className="sj-m-stat-lbl">本月篇数</span>
        </div>
        <div className="sj-m-stat-card">
          <span className="sj-m-stat-num">{fmtWords(totals.words)}</span>
          <span className="sj-m-stat-lbl">本月字数</span>
        </div>
        <div className="sj-m-stat-card">
          <span className="sj-m-stat-num">{withData.size}</span>
          <span className="sj-m-stat-lbl">记录天数</span>
        </div>
        <div className="sj-m-stat-card">
          <span className="sj-m-stat-num">{streak}</span>
          <span className="sj-m-stat-lbl">连续天数</span>
        </div>
      </div>

      <div className="sj-m-section">
        <div className="sj-m-section__title">本月分类分布</div>
        <div className="sj-m-group sj-m-catdist">
          {ranked.length === 0 && <p className="sj-m-empty">本月还没有记录</p>}
          {ranked.map(([key, count]) => {
            const c = categories.find((x) => x.key === key);
            return (
              <div key={key} className="sj-m-catrow">
                <span className="sj-m-catrow-name">
                  <i style={{ background: c?.color || "var(--sj-ink-3)" }} />
                  {c?.label || key}
                </span>
                <span className="sj-m-catrow-bar">
                  <i
                    style={{
                      width: `${(count / maxCat) * 100}%`,
                      background: c?.color || "var(--sj-accent)",
                    }}
                  />
                </span>
                <span className="sj-m-catrow-num">{count}</span>
              </div>
            );
          })}
        </div>
      </div>

      <p className="sj-m-stats-note">仅统计本月数据。</p>
    </div>
  );
}
