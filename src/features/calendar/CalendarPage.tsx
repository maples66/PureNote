import { useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Button, EmptyState, Icon, IconButton } from "../../components";
import { calendarMonth, calendarRange, isTauri, monthStats } from "../../ipc/client";
import type { CalendarDayDTO, CalendarEntryDTO, MonthStatsDTO } from "../../ipc/types";
import { labelOf, useCategories } from "../useCategories";
import type { PageProps } from "../types";
import { lunarOf, dateFromIso } from "../editor/lunar";
import { fetchWeather, type WeatherInfo } from "../weather/weather";
import { useSettings } from "../../settings/store";
import DayDots from "./DayDots";
import "../pages.css";
import "./calendar.css";

const WEEK = ["一", "二", "三", "四", "五", "六", "日"];
const MONTHS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** 周一为一周起点。 */
function weekStart(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const off = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - off);
  return x;
}

/** 主图绝对路径 → 256 缩略图 asset URL。 */
function thumbSrc(coverPath: string | null | undefined): string | null {
  if (!coverPath || !isTauri()) return null;
  const thumb = coverPath.endsWith(".webp")
    ? `${coverPath.slice(0, -".webp".length)}.t256.webp`
    : coverPath;
  return convertFileSrc(thumb);
}
function videoSrc(coverPath: string | null | undefined): string | null {
  if (!coverPath || !isTauri()) return null;
  return convertFileSrc(coverPath);
}

/** 视频首帧封面（静音、无控件、定位第 0 帧）。 */
function VideoCover({ src }: { src: string }) {
  return (
    <video
      className="sj-cl-thumb-img"
      src={src}
      muted
      playsInline
      preload="auto"
      onLoadedData={(e) => {
        try {
          e.currentTarget.currentTime = 0.01;
        } catch {
          /* ignore */
        }
      }}
    />
  );
}

/** 单条日记缩略图（视频 > 图片 > 文字）。 */
function EntryThumb({ entry }: { entry: CalendarEntryDTO }) {
  if (entry.coverKind === "video") {
    const v = videoSrc(entry.coverPath);
    return (
      <div className="sj-cl-thumb sj-cl-thumb--video">
        {v ? (
          <VideoCover src={v} />
        ) : (
          <span className="sj-cl-thumb-fallback">
            <Icon name="video" size={26} />
          </span>
        )}
        <span className="sj-cl-thumb-play">
          <Icon name="play" size={16} />
        </span>
      </div>
    );
  }
  if (entry.coverKind === "image") {
    const t = thumbSrc(entry.coverPath);
    return (
      <div className="sj-cl-thumb sj-cl-thumb--image">
        {t ? (
          <img className="sj-cl-thumb-img" src={t} alt="" loading="lazy" />
        ) : (
          <span className="sj-cl-thumb-fallback">
            <Icon name="image" size={26} />
          </span>
        )}
      </div>
    );
  }
  return <div className="sj-cl-thumb sj-cl-thumb--none" aria-hidden />;
}

type Mode = "month" | "week" | "day";

export default function CalendarPage({ onNavigate }: PageProps) {
  const categories = useCategories();
  const settings = useSettings();
  const available = true; // 网页预览注入演示数据；APK(Tauri) 走真实后端
  const today = new Date();
  const todayStr = iso(today);

  const [mode, setMode] = useState<Mode>("month");
  const [cursor, setCursor] = useState<Date>(
    () => new Date(today.getFullYear(), today.getMonth(), 1),
  );
  const [selected, setSelected] = useState<string>(todayStr);
  const [dayMap, setDayMap] = useState<Record<string, CalendarDayDTO>>({});
  const [stats, setStats] = useState<MonthStatsDTO | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [filterCat, setFilterCat] = useState<string>("");
  const [weather, setWeather] = useState<WeatherInfo | null>(null);

  // 数据加载：随 mode / cursor 变化取数。
  useEffect(() => {
    if (!available) return;
    const y = cursor.getFullYear();
    const m = cursor.getMonth() + 1;
    let alive = true;
    if (mode === "month") {
      calendarMonth(y, m)
        .then((days) => {
          if (!alive) return;
          const map: Record<string, CalendarDayDTO> = {};
          for (const d of days) map[d.date] = d;
          setDayMap(map);
        })
        .catch(() => alive && setDayMap({}));
    } else if (mode === "week") {
      const ws = weekStart(cursor);
      const we = new Date(ws);
      we.setDate(ws.getDate() + 6);
      calendarRange(iso(ws), iso(we))
        .then((days) => {
          if (!alive) return;
          const map: Record<string, CalendarDayDTO> = {};
          for (const d of days) map[d.date] = d;
          setDayMap(map);
        })
        .catch(() => alive && setDayMap({}));
    } else {
      const d = iso(cursor);
      calendarRange(d, d)
        .then((days) => {
          if (!alive) return;
          const map: Record<string, CalendarDayDTO> = {};
          for (const x of days) map[x.date] = x;
          setDayMap(map);
        })
        .catch(() => alive && setDayMap({}));
    }
    monthStats(y, m)
      .then((s) => alive && setStats(s))
      .catch(() => alive && setStats(null));
    return () => {
      alive = false;
    };
  }, [mode, cursor, available]);

  // 选中日变化：重置分类筛选。
  useEffect(() => setFilterCat(""), [selected]);

  // 天气：仅当选中「今天」且已开启天气并填了城市时获取。
  useEffect(() => {
    if (!available || !settings.weatherEnabled || !settings.weatherCity || selected !== todayStr) {
      setWeather(null);
      return;
    }
    let alive = true;
    fetchWeather(settings.weatherCity)
      .then((w) => alive && setWeather(w))
      .catch(() => alive && setWeather(null));
    return () => {
      alive = false;
    };
  }, [available, settings.weatherEnabled, settings.weatherCity, selected, todayStr]);

  const goToday = () => {
    setCursor(new Date(today.getFullYear(), today.getMonth(), 1));
    setSelected(todayStr);
  };
  const shift = (delta: number) => {
    if (mode === "month") setCursor((c) => new Date(c.getFullYear(), c.getMonth() + delta, 1));
    else if (mode === "week")
      setCursor((c) => {
        const n = new Date(c);
        n.setDate(n.getDate() + delta * 7);
        return n;
      });
    else
      setCursor((c) => {
        const n = new Date(c);
        n.setDate(n.getDate() + delta);
        return n;
      });
  };

  const monthLabel =
    mode === "day"
      ? `${cursor.getFullYear()}年 ${cursor.getMonth() + 1}月 ${cursor.getDate()}日`
      : mode === "week"
        ? `${cursor.getFullYear()}年 第${weekNo(cursor)}周`
        : `${cursor.getFullYear()}年 ${cursor.getMonth() + 1}月`;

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

  const selDay = dayMap[selected];
  const selLunar = useMemo(() => lunarOf(dateFromIso(selected)), [selected]);
  const selWeekday = `周${WEEK[(dateFromIso(selected).getDay() + 6) % 7] ?? ""}`;
  const selEntries = (selDay?.entries ?? []).filter(
    (e) => !filterCat || e.categoryKey === filterCat,
  );
  const selCats = selDay?.entries.map((e) => e.categoryKey) ?? [];

  // —— 详情面板内容（月/周用右侧栏；日视图并入主区）——
  const detail = (
    <DetailPanel
      available={available}
      selected={selected}
      isToday={selected === todayStr}
      weekday={selWeekday}
      lunar={selLunar?.lunar ?? ""}
      weather={weather}
      cats={selCats}
      categories={categories}
      filterCat={filterCat}
      onFilter={setFilterCat}
      entries={selEntries}
      onOpen={(entryId) => onNavigate("write", { date: selected, entryId })}
      onSeeAll={() => {
        setCursor(dateFromIso(selected));
        setMode("day");
      }}
      onWrite={() => onNavigate("write", { date: selected })}
    />
  );

  return (
    <section className="sj-page sj-cl-page">
      <div className="sj-cl-head">
        <div>
          <h1 className="sj-page-title">日历</h1>
          <p className="sj-page-sub">在时光的每一天，重温生活的温度</p>
        </div>
        <Button variant="ghost" className="sj-cl-today" onClick={goToday}>
          <Icon name="calendar-days" size={16} className="sj-ic" /> 今天
        </Button>
      </div>

      <div className="sj-cl-layout">
        <div className="sj-cl-card">
          <div className="sj-cl-card-head">
            <div className="sj-cl-nav">
              <IconButton icon="chevron-left" label="上一页" onClick={() => shift(-1)} />
              <button
                type="button"
                className="sj-cl-monthbtn"
                aria-haspopup="dialog"
                aria-expanded={pickerOpen}
                onClick={() => setPickerOpen((v) => !v)}
              >
                {monthLabel}
                <Icon name="chevron-down" size={15} />
              </button>
              <IconButton icon="chevron-right" label="下一页" onClick={() => shift(1)} />
            </div>
            <div className="sj-cl-seg" role="tablist" aria-label="视图切换">
              {(["month", "week", "day"] as Mode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  className={"sj-cl-seg__btn" + (mode === m ? " is-active" : "")}
                  onClick={() => {
                    setMode(m);
                    if (m === "week") setCursor(weekStart(dateFromIso(selected)));
                    if (m === "day") setCursor(dateFromIso(selected));
                  }}
                >
                  {m === "month" ? "月" : m === "week" ? "周" : "日"}
                </button>
              ))}
            </div>
          </div>

          {pickerOpen && (
            <MonthPicker
              cursor={cursor}
              onPick={(y, mth) => {
                setCursor(new Date(y, mth, 1));
                setMode("month");
                setPickerOpen(false);
              }}
              onClose={() => setPickerOpen(false)}
            />
          )}

          {mode === "month" && (
            <div className="sj-cl-grid" role="grid" aria-label={`${monthLabel} 日历`}>
              <div className="sj-cl-row" role="row">
                {WEEK.map((w) => (
                  <div key={w} className="sj-cl-weekday" role="columnheader">
                    {w}
                  </div>
                ))}
              </div>
              {chunk(cells, 7).map((row, ri) => (
                <div key={`r${ri}`} className="sj-cl-row" role="row">
                  {row.map((d, ci) => {
                    if (d === null) return <div key={`e${ri}-${ci}`} role="gridcell" aria-hidden />;
                    const key = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}-${pad(d)}`;
                    const info = dayMap[key];
                    const isToday = key === todayStr;
                    return (
                      <button
                        key={d}
                        type="button"
                        role="gridcell"
                        aria-label={`${key}${info ? `，${info.dots.length + info.extra} 个分类` : "，无记录"}`}
                        aria-selected={key === selected}
                        className={
                          "sj-cl-day" +
                          (isToday ? " today" : "") +
                          (key === selected ? " selected" : "")
                        }
                        onClick={() => setSelected(key)}
                      >
                        <span className="sj-cl-daynum">{d}</span>
                        {info && (
                          <DayDots dots={info.dots} extra={info.extra} hasMedia={info.hasMedia} />
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}

          {mode === "week" && (
            <WeekView
              anchor={cursor}
              dayMap={dayMap}
              todayStr={todayStr}
              selected={selected}
              onSelect={setSelected}
            />
          )}

          {mode === "day" && (
            <DayView
              entries={dayMap[iso(cursor)]?.entries ?? []}
              available={available}
              categories={categories}
              onOpen={(entryId) => onNavigate("write", { date: iso(cursor), entryId })}
              onWrite={() => onNavigate("write", { date: iso(cursor) })}
            />
          )}

          <div className="sj-cl-stats">
            <span className="sj-cl-stats-icon">
              <Icon name="chart-column" size={16} />
            </span>
            <span>
              {available && stats
                ? `本月已写 ${stats.entriesCount} 篇日记 · 共 ${stats.totalWords.toLocaleString()} 字`
                : "在应用内查看本月写作统计"}
            </span>
            <button type="button" className="sj-cl-stats-link" onClick={() => onNavigate("stats")}>
              查看统计 <Icon name="arrow-right" size={14} className="sj-ic" />
            </button>
          </div>
        </div>

        {mode !== "day" && <aside className="sj-cl-detail">{detail}</aside>}
      </div>
    </section>
  );
}

function weekNo(d: Date): number {
  const first = new Date(d.getFullYear(), 0, 1);
  return Math.ceil(((+d - +first) / 86400000 + first.getDay() + 1) / 7);
}

const chunk = <T,>(arr: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

/** 年月快选面板。 */
function MonthPicker({
  cursor,
  onPick,
  onClose,
}: {
  cursor: Date;
  onPick: (y: number, m: number) => void;
  onClose: () => void;
}) {
  const [year, setYear] = useState(cursor.getFullYear());
  return (
    <div className="sj-cl-picker" role="dialog" aria-label="选择年月">
      <div className="sj-cl-picker-year">
        <IconButton icon="chevron-left" label="上一年" onClick={() => setYear((y) => y - 1)} />
        <strong>{year} 年</strong>
        <IconButton icon="chevron-right" label="下一年" onClick={() => setYear((y) => y + 1)} />
      </div>
      <div className="sj-cl-picker-months">
        {MONTHS.map((_m, i) => (
          <button
            key={i}
            type="button"
            className={
              "sj-cl-picker-m" +
              (year === cursor.getFullYear() && i === cursor.getMonth() ? " is-active" : "")
            }
            onClick={() => onPick(year, i)}
          >
            {i + 1} 月
          </button>
        ))}
      </div>
      <button type="button" className="sj-cl-picker-close" onClick={onClose}>
        收起
      </button>
    </div>
  );
}

/** 周视图：一周 7 天横向卡片。 */
function WeekView({
  anchor,
  dayMap,
  todayStr,
  selected,
  onSelect,
}: {
  anchor: Date;
  dayMap: Record<string, CalendarDayDTO>;
  todayStr: string;
  selected: string;
  onSelect: (d: string) => void;
}) {
  const ws = weekStart(anchor);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(ws);
    d.setDate(ws.getDate() + i);
    return d;
  });
  return (
    <div className="sj-cl-week" role="grid" aria-label="周视图">
      {days.map((d) => {
        const key = iso(d);
        const info = dayMap[key];
        return (
          <button
            key={key}
            type="button"
            role="gridcell"
            className={
              "sj-cl-weekday-col" +
              (key === todayStr ? " today" : "") +
              (key === selected ? " selected" : "")
            }
            onClick={() => onSelect(key)}
          >
            <div className="sj-cl-weekday-top">周{WEEK[(d.getDay() + 6) % 7]}</div>
            <div className="sj-cl-weekday-num">{d.getDate()}</div>
            {info ? (
              <div className="sj-cl-weekday-dots">
                <DayDots dots={info.dots} extra={info.extra} hasMedia={info.hasMedia} />
              </div>
            ) : (
              <div className="sj-cl-weekday-empty">·</div>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** 日视图：选中日全部条目列表。 */
function DayView({
  entries,
  available,
  categories,
  onOpen,
  onWrite,
}: {
  entries: CalendarEntryDTO[];
  available: boolean;
  categories: ReturnType<typeof useCategories>;
  onOpen: (entryId: string) => void;
  onWrite: () => void;
}) {
  if (!available) {
    return (
      <EmptyState
        icon="calendar-days"
        title="在应用内查看当天日记"
        description="日历数据来自本机数据库，请在桌面应用中使用。"
      />
    );
  }
  if (entries.length === 0) {
    return (
      <EmptyState
        icon="pen-line"
        title="这一天还没有记录"
        description="写下一篇，这里就会留下痕迹。"
        action={
          <Button variant="primary" onClick={onWrite}>
            补记这一天
          </Button>
        }
      />
    );
  }
  return (
    <div className="sj-cl-daylist">
      {entries.map((e) => (
        <EntryCard
          key={e.id}
          entry={e}
          label={labelOf(categories, e.categoryKey)}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}

/** 右侧详情面板。 */
function DetailPanel({
  available,
  selected,
  isToday,
  weekday,
  lunar,
  weather,
  cats,
  categories,
  filterCat,
  onFilter,
  entries,
  onOpen,
  onSeeAll,
  onWrite,
}: {
  available: boolean;
  selected: string;
  isToday: boolean;
  weekday: string;
  lunar: string;
  weather: WeatherInfo | null;
  cats: string[];
  categories: ReturnType<typeof useCategories>;
  filterCat: string;
  onFilter: (k: string) => void;
  entries: CalendarEntryDTO[];
  onOpen: (entryId: string) => void;
  onSeeAll: () => void;
  onWrite: () => void;
}) {
  const d = dateFromIso(selected);
  const uniqueCats = Array.from(new Set(cats));
  return (
    <div className="sj-cl-detail-inner">
      <div className="sj-cl-detail-head">
        <h2 className="sj-cl-detail-title">
          {d.getMonth() + 1}月{d.getDate()}日
          {isToday && <span className="sj-cl-detail-today">今天</span>}
        </h2>
        {weather && (
          <span className="sj-cl-detail-weather">
            <Icon name={weather.icon} size={20} />
            {Math.round(weather.temperature)}°C
          </span>
        )}
      </div>
      <p className="sj-cl-detail-sub">
        {weekday}
        {lunar ? ` · 农历${lunar}` : ""}
      </p>

      {uniqueCats.length > 0 && (
        <div className="sj-cl-chips" role="group" aria-label="按分类筛选">
          <button
            type="button"
            className={"sj-cl-chip" + (filterCat === "" ? " is-active" : "")}
            onClick={() => onFilter("")}
          >
            全部
          </button>
          {uniqueCats.map((k) => (
            <button
              key={k}
              type="button"
              className={"sj-cl-chip" + (filterCat === k ? " is-active" : "")}
              onClick={() => onFilter(k)}
            >
              <span className="sj-cat-dot" style={{ background: catColor(categories, k) }} />
              {labelOf(categories, k)}
            </button>
          ))}
        </div>
      )}

      {entries.length > 0 ? (
        <div className="sj-cl-detail-list">
          {entries.map((e) => (
            <EntryCard
              key={e.id}
              entry={e}
              label={labelOf(categories, e.categoryKey)}
              onOpen={onOpen}
            />
          ))}
          <button type="button" className="sj-cl-seeall" onClick={onSeeAll}>
            查看当天全部日记 <Icon name="arrow-right" size={14} className="sj-ic" />
          </button>
        </div>
      ) : available ? (
        <div className="sj-cl-detail-empty">
          <p>这一天还没有记录。</p>
          <Button variant="primary" onClick={onWrite}>
            写点什么
          </Button>
        </div>
      ) : (
        <div className="sj-cl-detail-empty">
          <p>在应用内查看每日记录。</p>
        </div>
      )}
    </div>
  );
}

/** 详情/日视图里的单条日记卡片（缩略图 + 分类点 + 标题 + 摘要）。 */
function EntryCard({
  entry,
  label,
  onOpen,
}: {
  entry: CalendarEntryDTO;
  label: string;
  onOpen: (entryId: string) => void;
}) {
  const hasCover = entry.coverKind === "video" || entry.coverKind === "image";
  return (
    <button type="button" className="sj-cl-entrycard" onClick={() => onOpen(entry.id)}>
      {hasCover ? (
        <EntryThumb entry={entry} />
      ) : (
        <span
          className="sj-cl-entrycard-mark"
          style={{ background: entry.categoryColor }}
          aria-hidden
        />
      )}
      <span className="sj-cl-entrycard-body">
        <span className="sj-cl-entrycard-cat">
          <span className="sj-cat-dot" style={{ background: entry.categoryColor }} />
          {label}
        </span>
        {entry.title && <span className="sj-cl-entrycard-title">{entry.title}</span>}
        <span className="sj-cl-entrycard-snippet">{entry.snippet || "（无正文）"}</span>
      </span>
    </button>
  );
}

function catColor(categories: ReturnType<typeof useCategories>, key: string): string {
  return categories.find((c) => c.key === key)?.color ?? "var(--sj-cat-custom)";
}
