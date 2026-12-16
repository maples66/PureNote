import { useEffect, useMemo, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Button, Icon, IconButton, Popover, PopoverItem } from "../../components";
import { calendarMonth, calendarRange, isTauri, monthStats } from "../../ipc/client";
import type { CalendarDayDTO, CalendarEntryDTO, MonthStatsDTO } from "../../ipc/types";
import { labelOf, useCategories } from "../useCategories";
import type { PageProps } from "../types";
import { lunarOf, dateFromIso } from "../editor/lunar";
import { fetchWeather, type WeatherInfo } from "../weather/weather";
import { useSettings } from "../../settings/store";
import DayDots, { DayMediaKinds } from "./DayDots";
import "../pages.css";
import "./calendar.css";

const WEEK = ["一", "二", "三", "四", "五", "六", "日"];
const MONTHS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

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

export default function CalendarPage({ onNavigate }: PageProps) {
  const categories = useCategories();
  const settings = useSettings();
  const available = true; // 网页预览注入演示数据；APK(Tauri) 走真实后端
  const today = new Date();
  const todayStr = iso(today);

  const [cursor, setCursor] = useState<Date>(
    () => new Date(today.getFullYear(), today.getMonth(), 1),
  );
  const [selected, setSelected] = useState<string>(todayStr);
  const [dayMap, setDayMap] = useState<Record<string, CalendarDayDTO>>({});
  const [fullDay, setFullDay] = useState<{
    date: string;
    day: CalendarDayDTO | null;
  } | null>(null);
  const [stats, setStats] = useState<MonthStatsDTO | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [filterCat, setFilterCat] = useState<string>("");
  const [weather, setWeather] = useState<WeatherInfo | null>(null);

  // 数据加载：随月份切换取整月聚合与月统计。
  useEffect(() => {
    if (!available) return;
    const y = cursor.getFullYear();
    const m = cursor.getMonth() + 1;
    let alive = true;
    calendarMonth(y, m)
      .then((days) => {
        if (!alive) return;
        const map: Record<string, CalendarDayDTO> = {};
        for (const d of days) map[d.date] = d;
        setDayMap(map);
      })
      .catch(() => alive && setDayMap({}));
    monthStats(y, m)
      .then((s) => alive && setStats(s))
      .catch(() => alive && setStats(null));
    return () => {
      alive = false;
    };
  }, [cursor, available]);

  // 选中日：单日拉取完整条目（月历接口每日仅返回前 3 条摘要）。
  useEffect(() => {
    if (!available) return;
    const date = selected;
    let alive = true;
    calendarRange(date, date)
      .then((days) => {
        if (alive) setFullDay({ date, day: days[0] ?? null });
      })
      .catch(() => {
        if (alive) setFullDay({ date, day: null });
      });
    return () => {
      alive = false;
    };
  }, [selected, available]);

  // 天气：仅当选中「今天」且已开启天气并填了城市时获取。
  useEffect(() => {
    if (
      !available ||
      !settings.networkEnabled ||
      !settings.weatherEnabled ||
      !settings.weatherCity ||
      selected !== todayStr
    ) {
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
  }, [
    available,
    settings.networkEnabled,
    settings.weatherEnabled,
    settings.weatherCity,
    selected,
    todayStr,
  ]);

  const goToday = () => {
    setCursor(new Date(today.getFullYear(), today.getMonth(), 1));
    setSelected(todayStr);
  };
  const shift = (delta: number) => {
    setCursor((c) => new Date(c.getFullYear(), c.getMonth() + delta, 1));
  };

  const monthLabel = `${cursor.getFullYear()}年 ${cursor.getMonth() + 1}月`;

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

  // 顶部分类胶囊：优先展示前 4 个；选中隐藏分类时替换末位展示。
  const baseCats = categories.slice(0, 4);
  const activeCat = filterCat ? categories.find((c) => c.key === filterCat) : undefined;
  const pillCats =
    activeCat && !baseCats.some((c) => c.key === activeCat.key)
      ? [...baseCats.slice(0, 3), activeCat]
      : baseCats;
  const moreCats = categories.filter((c) => !pillCats.some((p) => p.key === c.key));
  const filterLabel = filterCat ? labelOf(categories, filterCat) : "";

  const selDay =
    (fullDay && fullDay.date === selected ? fullDay.day : null) ?? dayMap[selected];
  const selLunar = useMemo(() => lunarOf(dateFromIso(selected)), [selected]);
  const selWeekday = `周${WEEK[(dateFromIso(selected).getDay() + 6) % 7] ?? ""}`;
  const selEntries = (selDay?.entries ?? []).filter(
    (e) => !filterCat || e.categoryKey === filterCat,
  );

  const detail = (
    <DetailPanel
      available={available}
      selected={selected}
      isToday={selected === todayStr}
      weekday={selWeekday}
      lunar={selLunar?.lunar ?? ""}
      weather={weather}
      entries={selEntries}
      emptyText={
        filterCat ? `这一天没有「${filterLabel}」分类的记录。` : "这一天还没有记录。"
      }
      showWrite={!filterCat}
      categories={categories}
      onOpen={(entryId) => onNavigate("write", { date: selected, entryId })}
      onWrite={() => onNavigate("write", { date: selected })}
      onStats={() => onNavigate("stats")}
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

            <div className="sj-cl-filter" role="group" aria-label="按分类筛选">
              <button
                type="button"
                className={"sj-cl-pill" + (filterCat === "" ? " is-active" : "")}
                onClick={() => setFilterCat("")}
              >
                全部
              </button>
              {pillCats.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  className={"sj-cl-pill" + (filterCat === c.key ? " is-active" : "")}
                  onClick={() => setFilterCat(c.key)}
                >
                  <span className="sj-cat-dot" style={{ background: c.color }} />
                  {c.label}
                </button>
              ))}
              {moreCats.length > 0 && (
                <Popover label="更多分类" trigger={<Icon name="more-horizontal" size={18} />}>
                  {moreCats.map((c) => (
                    <PopoverItem key={c.key} onClick={() => setFilterCat(c.key)}>
                      <span className="sj-cat-dot" style={{ background: c.color }} />
                      {c.label}
                      {filterCat === c.key && <Icon name="check" size={14} />}
                    </PopoverItem>
                  ))}
                </Popover>
              )}
            </div>
          </div>

          {pickerOpen && (
            <MonthPicker
              cursor={cursor}
              onPick={(y, mth) => {
                setCursor(new Date(y, mth, 1));
                setPickerOpen(false);
              }}
              onClose={() => setPickerOpen(false)}
            />
          )}

          <div className="sj-cl-grid-wrap">
            <div className="sj-cl-grid" role="grid" aria-label={`${monthLabel} 日历`}>
              <div className="sj-cl-row sj-cl-row--head" role="row">
                {WEEK.map((w) => (
                  <div key={w} className="sj-cl-weekday" role="columnheader">
                    {w}
                  </div>
                ))}
              </div>
              {chunk(cells, 7).map((row, ri) => (
                <div key={`r${ri}`} className="sj-cl-row sj-cl-row--week" role="row">
                  {row.map((d, ci) => {
                    if (d === null) return <div key={`e${ri}-${ci}`} role="gridcell" aria-hidden />;
                    const key = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}-${pad(d)}`;
                    const info = dayMap[key];
                    const isToday = key === todayStr;
                    const muted =
                      !!filterCat &&
                      !(info?.categoryKeys ?? []).includes(filterCat);
                    return (
                      <button
                        key={d}
                        type="button"
                        role="gridcell"
                        aria-label={`${key}${info ? `，${info.categoryKeys.length} 个分类` : "，无记录"}`}
                        aria-selected={key === selected}
                        disabled={muted}
                        className={
                          "sj-cl-day" +
                          (isToday ? " today" : "") +
                          (key === selected ? " selected" : "") +
                          (muted ? " is-muted" : "")
                        }
                        onClick={() => setSelected(key)}
                      >
                        <DayMediaKinds kinds={(info?.entries ?? []).map((e) => e.coverKind)} />
                        <span className="sj-cl-daynum">{d}</span>
                        {info && (
                          <DayDots dots={info.dots} extra={info.extra} hasMedia={false} />
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <div className="sj-cl-stats">
            <span className="sj-cl-stats-icon">
              <Icon name="chart-column" size={16} />
            </span>
            <span>
              {available && stats
                ? `本月已写 ${stats.entriesCount} 篇日记 · 共 ${stats.totalWords.toLocaleString()} 字`
                : "在应用内查看本月写作统计"}
            </span>
          </div>
        </div>

        <aside className="sj-cl-detail">{detail}</aside>
      </div>
    </section>
  );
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

/** 右侧详情面板。 */
function DetailPanel({
  available,
  selected,
  isToday,
  weekday,
  lunar,
  weather,
  entries,
  emptyText,
  showWrite,
  categories,
  onOpen,
  onWrite,
  onStats,
}: {
  available: boolean;
  selected: string;
  isToday: boolean;
  weekday: string;
  lunar: string;
  weather: WeatherInfo | null;
  entries: CalendarEntryDTO[];
  emptyText: string;
  showWrite: boolean;
  categories: ReturnType<typeof useCategories>;
  onOpen: (entryId: string) => void;
  onWrite: () => void;
  onStats: () => void;
}) {
  const d = dateFromIso(selected);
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
        </div>
      ) : available ? (
        <div className="sj-cl-detail-empty">
          <p>{emptyText}</p>
          {showWrite && (
            <Button variant="primary" onClick={onWrite}>
              写点什么
            </Button>
          )}
        </div>
      ) : (
        <div className="sj-cl-detail-empty">
          <p>在应用内查看每日记录。</p>
        </div>
      )}

      <div className="sj-cl-detail-foot">
        <button type="button" className="sj-cl-monthstats" onClick={onStats}>
          查看本月统计 <Icon name="chevron-right" size={14} />
        </button>
      </div>
    </div>
  );
}

/** 详情里的单条日记卡片（缩略图 + 分类点 + 标题 + 摘要）。 */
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
