import { useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Icon, Sheet } from "../components";
import VideoCover from "../components/VideoCover";
import DayDots from "../features/calendar/DayDots";
import { calendarMonth, isTauri, monthStats } from "../ipc/client";
import type { CalendarDayDTO, CalendarEntryDTO, MonthStatsDTO } from "../ipc/types";
import { labelOf, useCategories } from "../features/useCategories";
import { lunarOf, dateFromIso } from "../features/editor/lunar";
import type { PageProps } from "../features/types";
import "./mobile-calendar.css";

const WEEK = ["一", "二", "三", "四", "五", "六", "日"];
const pad = (n: number) => String(n).padStart(2, "0");

function thumbUrl(entry: CalendarEntryDTO): string | null {
  const path = entry.coverPath;
  if (!path || !isTauri()) return null;
  const src =
    entry.coverKind === "image" && path.endsWith(".webp")
      ? `${path.slice(0, -".webp".length)}.t256.webp`
      : path;
  return convertFileSrc(src);
}

function MThumb({ entry }: { entry: CalendarEntryDTO }) {
  if (entry.coverKind !== "video" && entry.coverKind !== "image") return null;
  if (entry.coverKind === "video") {
    return (
      <div className="sj-mc-thumb sj-mc-thumb--video">
        <span className="sj-mc-thumb-fb">
          <Icon name="video" size={24} />
        </span>
        <VideoCover path={entry.coverPath ?? null} className="sj-mc-thumb-video" />
        <span className="sj-mc-play">
          <Icon name="play" size={14} />
        </span>
      </div>
    );
  }
  const url = thumbUrl(entry);
  return (
    <div className="sj-mc-thumb sj-mc-thumb--image">
      {url ? (
        <img src={url} alt="" loading="lazy" />
      ) : (
        <span className="sj-mc-thumb-fb">
          <Icon name="image" size={24} />
        </span>
      )}
    </div>
  );
}

export default function MobileCalendar({ onNavigate }: PageProps) {
  const categories = useCategories();
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [dayMap, setDayMap] = useState<Record<string, CalendarDayDTO>>({});
  const [stats, setStats] = useState<MonthStatsDTO | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const y = cursor.getFullYear();
    const m = cursor.getMonth() + 1;
    calendarMonth(y, m)
      .then((days) => {
        const map: Record<string, CalendarDayDTO> = {};
        for (const d of days) map[d.date] = d;
        setDayMap(map);
      })
      .catch(() => setDayMap({}));
    monthStats(y, m)
      .then(setStats)
      .catch(() => setStats(null));
  }, [cursor]);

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

  const sel = selected ? dayMap[selected] : null;
  const selLunar = selected ? lunarOf(dateFromIso(selected)) : null;
  const selWeekday = selected ? `周${WEEK[(dateFromIso(selected).getDay() + 6) % 7] ?? ""}` : "";

  return (
    <div className="sj-mc">
      <div className="sj-mc-head">
        <button
          type="button"
          aria-label="上个月"
          onClick={() => setCursor((c) => new Date(c.getFullYear(), c.getMonth() - 1, 1))}
        >
          <Icon name="chevron-left" size={22} />
        </button>
        <strong>
          {cursor.getFullYear()}年{cursor.getMonth() + 1}月
        </strong>
        <button
          type="button"
          aria-label="下个月"
          onClick={() => setCursor((c) => new Date(c.getFullYear(), c.getMonth() + 1, 1))}
        >
          <Icon name="chevron-right" size={22} />
        </button>
        <button
          type="button"
          className="sj-mc-today"
          onClick={() => setCursor(new Date(today.getFullYear(), today.getMonth(), 1))}
        >
          今天
        </button>
      </div>

      <div className="sj-mc-weekrow">
        {WEEK.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>

      <div className="sj-mc-grid">
        {cells.map((d, i) => {
          if (d === null) return <span key={`x${i}`} className="sj-mc-cell empty" />;
          const key = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}-${pad(d)}`;
          const info = dayMap[key];
          return (
            <button
              key={key}
              type="button"
              className={
                "sj-mc-cell" + (key === todayStr ? " today" : "") + (key === selected ? " sel" : "")
              }
              onClick={() => setSelected(key)}
            >
              <span className="sj-mc-media">
                {info &&
                  Array.from(new Set(info.entries.map((e) => e.coverKind).filter((k) => k))).map(
                    (k) => (
                      <Icon
                        key={k}
                        name={k === "video" ? "video" : k === "audio" ? "mic" : "image"}
                        size={11}
                      />
                    ),
                  )}
              </span>
              <span className="sj-mc-numband">
                <span className="sj-mc-num">{d}</span>
              </span>
              <span className="sj-mc-dotslot">
                {info && <DayDots dots={info.dots} extra={info.extra} hasMedia={false} />}
              </span>
            </button>
          );
        })}
      </div>

      {stats && (
        <div className="sj-mc-foot">
          本月已写 {stats.entriesCount} 篇 · 共 {stats.totalWords.toLocaleString()} 字
        </div>
      )}

      <Sheet
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={
          selected
            ? `${dateFromIso(selected).getMonth() + 1}月${dateFromIso(selected).getDate()}日`
            : ""
        }
      >
        <p className="sj-mc-sub">
          {selWeekday}
          {selLunar ? ` · 农历${selLunar.lunar}` : ""}
        </p>
        {sel && sel.entries.length > 0 ? (
          <div className="sj-mc-entries">
            {sel.entries.map((e) => (
              <button
                key={e.id}
                type="button"
                className="sj-mc-entry"
                onClick={() =>
                  onNavigate("write", {
                    date: selected ?? undefined,
                    category: e.categoryKey,
                    entryId: e.id,
                  })
                }
              >
                <MThumb entry={e} />
                <span className="sj-mc-entry-body">
                  <span className="sj-mc-entry-cat">
                    <span className="sj-cat-dot" style={{ background: e.categoryColor }} />
                    {labelOf(categories, e.categoryKey)}
                  </span>
                  {e.title && <span className="sj-mc-entry-title">{e.title}</span>}
                  <span className="sj-mc-entry-snippet">{e.snippet || "（无正文）"}</span>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="sj-mc-empty">
            <p>这一天还没有记录。</p>
            <button
              type="button"
              className="sj-mc-write"
              onClick={() => onNavigate("write", { date: selected ?? undefined })}
            >
              <Icon name="pen-line" size={16} /> 写点什么
            </button>
          </div>
        )}
        {sel && sel.entries.length > 0 && (
          <button
            type="button"
            className="sj-mc-seeall"
            onClick={() => onNavigate("write", { date: selected ?? undefined })}
          >
            去这一天写日记 <Icon name="arrow-right" size={14} />
          </button>
        )}
      </Sheet>
    </div>
  );
}
