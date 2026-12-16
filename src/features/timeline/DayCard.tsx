import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Icon } from "../../components";
import { isTauri } from "../../ipc/client";
import type { TimelineEntryDTO } from "../../ipc/types";

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

/** 主图绝对路径 → 256 缩略图 asset URL。 */
function thumbSrc(coverPath: string | null): string | null {
  if (!coverPath || !isTauri()) return null;
  const thumb = coverPath.endsWith(".webp")
    ? `${coverPath.slice(0, -".webp".length)}.t256.webp`
    : coverPath;
  return convertFileSrc(thumb);
}

/** 视频主文件 asset URL（用于首帧封面）。 */
function videoSrc(coverPath: string | null): string | null {
  if (!coverPath || !isTauri()) return null;
  return convertFileSrc(coverPath);
}

function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function dateParts(iso: string): { mm: string; dd: string; weekday: string } {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y || 1970, (m || 1) - 1, d || 1);
  return {
    mm: String(m || 1).padStart(2, "0"),
    dd: String(d || 1).padStart(2, "0"),
    weekday: `周${WEEK[dt.getDay()] ?? ""}`,
  };
}

export interface DayCardProps {
  date: string;
  items: TimelineEntryDTO[];
  side: "left" | "right";
  onOpen?: (item: TimelineEntryDTO) => void;
  catLabel?: (key: string) => string;
}

/** 媒体优先级：视频 > 图片；音频不占封面（走文字卡片）。 */
function coverPriority(item: TimelineEntryDTO): "video" | "image" | null {
  if (item.coverKind === "video") return "video";
  if (item.coverKind === "image") return "image";
  return null;
}

/** 视频首帧封面：静音、无控件、加载后定位到第 0 帧，并回报时长。 */
function VideoCover({ src, onDuration }: { src: string; onDuration?: (s: number) => void }) {
  return (
    <video
      className="sj-tlc__img"
      src={src}
      muted
      playsInline
      preload="auto"
      onLoadedMetadata={(e) => {
        const d = e.currentTarget.duration;
        if (Number.isFinite(d)) onDuration?.(d);
      }}
      onLoadedData={(e) => {
        const v = e.currentTarget;
        try {
          v.currentTime = 0.01;
        } catch {
          /* 某些源不支持精确定位，忽略 */
        }
      }}
    />
  );
}

/**
 * 时光轴节点：中轴一侧的固定尺寸卡片（封面 + 摘要）。
 * 分类胶囊固定在卡片上方正中间：同日多分类时带尖头并可点击循环切换，单分类仅显示文字。
 */
export default function DayCard({ date, items, side, onOpen, catLabel }: DayCardProps) {
  const defaultIdx = useMemo(() => {
    const v = items.findIndex((i) => i.coverKind === "video");
    if (v >= 0) return v;
    const im = items.findIndex((i) => i.coverKind === "image");
    if (im >= 0) return im;
    return 0;
  }, [items]);
  const [active, setActive] = useState(defaultIdx);
  const idx = Math.min(active, Math.max(0, items.length - 1));
  const item = items[idx];
  const [duration, setDuration] = useState<number | null>(null);
  useEffect(() => setDuration(null), [idx]);

  if (!item) return null;

  const cover = coverPriority(item);
  const label = (k: string) => catLabel?.(k) ?? k;
  const { mm, dd, weekday } = dateParts(date);

  const meta = (() => {
    if (cover === "video") {
      return { icon: "video", text: duration ? `${fmtDuration(duration)} · 视频` : "视频" };
    }
    if (cover === "image") {
      return { icon: "image", text: `${Math.max(1, item.mediaCount)} 张图片` };
    }
    if (item.coverKind === "audio") {
      return { icon: "headphones", text: `${Math.max(1, item.mediaCount)} 段音频` };
    }
    if (item.mediaCount > 0) {
      return { icon: "image", text: `含 ${item.mediaCount} 个媒体` };
    }
    return null;
  })();

  return (
    <div
      className={`sj-tlc sj-tlc--${side}${cover ? "" : " sj-tlc--text"}${
        item.title ? " sj-tlc--titled" : ""
      }`}
    >
      <span className="sj-tlc__dot" aria-hidden />
      <div className="sj-tlc__date">
        <strong>
          {mm}.{dd}
        </strong>
        <span>{weekday}</span>
      </div>

      <div className="sj-tlc__wrap">
        {items.length > 1 ? (
          <button
            type="button"
            className="sj-tlc__cat sj-tlc__cat--multi"
            style={{ "--cat": item.categoryColor } as CSSProperties}
            aria-label={`切换分类，当前 ${label(item.categoryKey)}`}
            title="切换同日分类"
            onClick={(e) => {
              e.stopPropagation();
              setActive((i) => (i + 1) % items.length);
            }}
          >
            <span className="sj-tlc__catdot" aria-hidden />
            <span>{label(item.categoryKey)}</span>
            <Icon name="chevron-right" size={14} />
          </button>
        ) : (
          <span
            className="sj-tlc__cat sj-tlc__cat--single"
            style={{ "--cat": item.categoryColor } as CSSProperties}
          >
            {label(item.categoryKey)}
          </span>
        )}

        <article className="sj-tlc__card">
          <button
            type="button"
            className="sj-tlc__open"
            aria-label={`查看 ${date} 的${label(item.categoryKey)}日记`}
            onClick={() => onOpen?.(item)}
          />

          <div className="sj-tlc__body">
            {cover && (
              <div className={`sj-tlc__thumb sj-tlc__thumb--${cover}`}>
                {cover === "image" &&
                  (() => {
                    const t = thumbSrc(item.coverPath ?? null);
                    return t ? (
                      <img className="sj-tlc__img" src={t} alt="" loading="lazy" />
                    ) : (
                      <span className="sj-tlc__fallback" aria-hidden>
                        <Icon name="image" size={28} />
                      </span>
                    );
                  })()}
                {cover === "video" &&
                  (() => {
                    const v = videoSrc(item.coverPath ?? null);
                    return v ? (
                      <VideoCover src={v} onDuration={setDuration} />
                    ) : (
                      <span className="sj-tlc__fallback" aria-hidden>
                        <Icon name="video" size={28} />
                      </span>
                    );
                  })()}
                {cover === "video" && (
                  <span className="sj-tlc__play" aria-hidden>
                    <Icon name="play" size={18} />
                  </span>
                )}
              </div>
            )}

            <div className="sj-tlc__content">
              <div className="sj-tlc__text">
                {item.title && <h3 className="sj-tlc__title">{item.title}</h3>}
                <p className="sj-tlc__snippet">{item.snippet || "（无正文）"}</p>
              </div>

              {meta && (
                <div className="sj-tlc__meta">
                  <Icon name={meta.icon} size={15} />
                  <span>{meta.text}</span>
                </div>
              )}
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}
