import { useMemo, useState } from "react";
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

function dateLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  return `${m}月${d}日 · 周${WEEK[dt.getDay()] ?? ""}`;
}

export interface DayCardProps {
  date: string;
  items: TimelineEntryDTO[];
  side: "left" | "right";
  onOpen?: (item: TimelineEntryDTO) => void;
  catLabel?: (key: string) => string;
}

/** 媒体优先级：视频 > 图片；音频忽略。 */
function coverPriority(item: TimelineEntryDTO): "video" | "image" | null {
  if (item.coverKind === "video") return "video";
  if (item.coverKind === "image") return "image";
  return null;
}

/** 视频首帧封面：静音、无控件、加载后定位到第 0 帧。 */
function VideoCover({ src }: { src: string }) {
  return (
    <video
      className="sj-tlnode__img"
      src={src}
      muted
      playsInline
      preload="auto"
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
 * 时间轴节点：中轴一侧的固定尺寸缩略卡片 + 外侧该日全部分类颜色点。
 * 默认展示媒体优先（视频>图片）的条目；点击颜色点切换缩略内容。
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
  const idx = Math.min(active, items.length - 1);
  const item = items[idx]!;
  const cover = coverPriority(item);
  const label = (k: string) => catLabel?.(k) ?? k;

  return (
    <div className={`sj-tlnode sj-tlnode--${side}`}>
      <span className="sj-tlnode__dot" aria-hidden />
      <div className="sj-tlnode__date">{dateLabel(date)}</div>
      <article
        className="sj-tlnode__card"
        role="button"
        tabIndex={0}
        aria-label={`查看 ${date} 的日记`}
        onClick={() => onOpen?.(item)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen?.(item);
          }
        }}
      >
        <div className="sj-tlnode__thumb">
          {cover === "image" &&
            (() => {
              const t = thumbSrc(item.coverPath ?? null);
              return t ? (
                <img className="sj-tlnode__img" src={t} alt="" loading="lazy" />
              ) : (
                <span className="sj-tlnode__media-icon" aria-hidden>
                  <Icon name="image" size={30} />
                </span>
              );
            })()}
          {cover === "video" &&
            (() => {
              const v = videoSrc(item.coverPath ?? null);
              return v ? (
                <VideoCover src={v} />
              ) : (
                <span className="sj-tlnode__media-icon" aria-hidden>
                  <Icon name="video" size={30} />
                </span>
              );
            })()}
          {!cover && (
            <div className="sj-tlnode__text">
              {item.title && <div className="sj-tlnode__title">{item.title}</div>}
              <div className="sj-tlnode__snippet">
                {item.snippet || <span className="sj-note">（无正文）</span>}
              </div>
            </div>
          )}
          {cover === "video" && <span className="sj-tlnode__badge">视频</span>}
        </div>

        <div className="sj-tlnode__dots" role="tablist" aria-label="同日分类切换">
          {items.map((it, i) => (
            <button
              key={it.id}
              type="button"
              role="tab"
              aria-selected={i === idx}
              aria-label={label(it.categoryKey)}
              title={label(it.categoryKey)}
              className={`sj-tlnode__catdot${i === idx ? " active" : ""}`}
              style={{ background: it.categoryColor }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                setActive(i);
              }}
            />
          ))}
        </div>
      </article>
    </div>
  );
}
