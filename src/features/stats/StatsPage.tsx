import { useEffect, useMemo, useState } from "react";
import { Button, EmptyState, IconButton, PageHeader } from "../../components";
import { calendarMonth } from "../../ipc/client";
import type { CalendarDayDTO } from "../../ipc/types";
import { useCategories } from "../useCategories";
import type { PageProps } from "../types";
import "../pages.css";
import "./stats.css";

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** 把 ISO 日期转成可比较的“天序号”（UTC，避开时区边界）。 */
function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.floor(Date.UTC(y || 1970, (m || 1) - 1, d || 1) / 86_400_000);
}

function longestStreak(dates: string[]): number {
  const days = [...new Set(dates.map(dayNumber))].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const n of days) {
    run = prev !== null && n === prev + 1 ? run + 1 : 1;
    if (run > best) best = run;
    prev = n;
  }
  return best;
}

/**
 * 统计：真实数据来自 `calendar_month`（每月有记录的日子 + 分类色点 + 是否有媒体）。
 * 只统计「今年」，不虚构字数、打卡或推荐数据。
 */
export default function StatsPage(_props: PageProps) {
  const categories = useCategories();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [months, setMonths] = useState<CalendarDayDTO[][] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const available = true; // 网页预览注入演示数据；APK(Tauri) 走真实后端

  useEffect(() => {
    setMonths(null);
    setFailed(false);
    if (!available) return;
    let cancelled = false;
    Promise.all(MONTHS.map((m) => calendarMonth(year, m)))
      .then((list) => {
        if (!cancelled) setMonths(list);
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          setMonths([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [year, available, attempt]);

  const data = useMemo(() => {
    const dayMap = new Map<string, CalendarDayDTO>();
    const catDays = new Map<string, number>();
    const monthly: number[] = [];
    let entries = 0;
    let mediaDays = 0;
    for (const month of months ?? []) {
      let count = 0;
      for (const d of month) {
        if (!d.dots.length) continue;
        count += 1;
        dayMap.set(d.date, d);
        entries += d.dots.length + (d.extra ?? 0);
        if (d.hasMedia) mediaDays += 1;
        for (const dot of d.dots) catDays.set(dot.key, (catDays.get(dot.key) ?? 0) + 1);
      }
      monthly.push(count);
    }
    const totalDays = dayMap.size;
    return {
      totalDays,
      entries,
      mediaDays,
      monthly,
      streak: longestStreak([...dayMap.keys()]),
      cats: [...catDays.entries()]
        .map(([key, days]) => {
          const def = categories.find((c) => c.key === key);
          return {
            key,
            label: def?.label ?? key,
            color: def?.color ?? "var(--sj-cat-custom)",
            days,
          };
        })
        .sort((a, b) => b.days - a.days),
    };
  }, [months, categories]);

  const maxMonth = Math.max(1, ...data.monthly);
  const loading = available && months === null;

  return (
    <section className="sj-page sj-page--sub sj-stats">
      <PageHeader
        title="统计"
        subtitle="按年汇总，只在本机计算。"
        actions={
          <div className="sj-year" role="group" aria-label="统计年份">
            <IconButton icon="chevron-left" label="上一年" onClick={() => setYear((y) => y - 1)} />
            <span className="sj-year__label">{year} 年</span>
            <IconButton
              icon="chevron-right"
              label="下一年"
              disabled={year >= now.getFullYear()}
              onClick={() => setYear((y) => y + 1)}
            />
          </div>
        }
      />

      <div className="sj-subscroll">
        <div className="sj-subinner sj-stats__inner">
          {!available ? (
            <EmptyState
              icon="chart-column"
              title="统计需要本机数据"
              description="请在桌面或移动端应用内查看。"
            />
          ) : loading ? (
            <EmptyState
              icon="chart-column"
              title="正在汇总记录"
              description="正在读取这一年的日记…"
            />
          ) : failed ? (
            <EmptyState
              icon="chart-column"
              title="统计暂时读不到"
              description="请稍后再试，数据不会丢失。"
              action={
                <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
                  重试
                </Button>
              }
            />
          ) : (
            <>
              <div className="sj-stats-summary">
                <div className="sj-stat">
                  <strong>{data.totalDays}</strong>
                  <span>记录天数</span>
                </div>
                <div className="sj-stat">
                  <strong>{data.entries}</strong>
                  <span>日记篇数</span>
                </div>
                <div className="sj-stat">
                  <strong>{data.streak}</strong>
                  <span>最长连续</span>
                </div>
                <div className="sj-stat">
                  <strong>{data.mediaDays}</strong>
                  <span>影像天数</span>
                </div>
              </div>

              <section className="sj-stats-block" aria-labelledby="stats-month">
                <h2 id="stats-month">每月记录</h2>
                {data.totalDays === 0 ? (
                  <p className="sj-stats-empty__line">这一年还没有记录，今天可以写下第一行。</p>
                ) : (
                  <div
                    className="sj-stats-bars"
                    role="img"
                    aria-label={`${year} 年每月有记录的天数`}
                  >
                    {data.monthly.map((n, i) => (
                      <div className="sj-stats-col" key={i} title={`${i + 1} 月 · ${n} 天`}>
                        <span className="sj-stats-col__num">{n > 0 ? n : ""}</span>
                        <span
                          className="sj-stats-col__bar"
                          style={{ height: `${Math.max(n > 0 ? 6 : 2, (n / maxMonth) * 100)}%` }}
                          data-empty={n === 0 || undefined}
                        />
                        <span className="sj-stats-col__label">{i + 1}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="sj-stats-block" aria-labelledby="stats-cats">
                <h2 id="stats-cats">
                  分类分布 <small>按有记录的天数计算</small>
                </h2>
                {data.cats.length === 0 ? (
                  <p className="sj-stats-empty__line">还没有可统计的分类记录。</p>
                ) : (
                  <ul className="sj-stats-cats">
                    {data.cats.map((c) => (
                      <li key={c.key}>
                        <span className="sj-cat-dot" style={{ background: c.color }} aria-hidden />
                        <span className="sj-stats-cat__label">{c.label}</span>
                        <span className="sj-stats-cat__track" aria-hidden>
                          <span
                            className="sj-stats-cat__fill"
                            style={{
                              width: `${Math.max(4, (c.days / Math.max(1, data.totalDays)) * 100)}%`,
                              background: c.color,
                            }}
                          />
                        </span>
                        <span className="sj-stats-cat__num">{c.days} 天</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
