import { useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Icon } from "../../components";
import { isTauri } from "../../ipc/client";
import type { TimelineEntryDTO } from "../../ipc/types";

const COVER_ICON: Record<string, string> = { video: "video", image: "image", audio: "headphones" };

/** 由主图绝对路径推导 256 缩略图路径（`<stem>.webp` → `<stem>.t256.webp`）。 */
function thumbSrc(coverPath: string | null, kind: string | null): string | null {
  if (!coverPath || kind !== "image") return null;
  const thumb = coverPath.endsWith(".webp")
    ? `${coverPath.slice(0, -".webp".length)}.t256.webp`
    : coverPath;
  return isTauri() ? convertFileSrc(thumb) : null;
}

export interface DayCardProps {
  date: string;
  items: TimelineEntryDTO[];
  onOpen?: (item: TimelineEntryDTO) => void;
  catLabel?: (key: string) => string;
}

/**
 * 时间轴单日卡片：同日多分类通过卡片内切换查看；切换后卡片高度稳定（固定 min-height，design-spec §5.2）。
 */
export default function DayCard({ date, items, onOpen, catLabel }: DayCardProps) {
  const [active, setActive] = useState(0);
  const item = items[Math.min(active, items.length - 1)]!;
  const hasCover = !!item.coverKind;
  const label = (k: string) => catLabel?.(k) ?? k;

  return (
    <article
      className="sj-daycard"
      role="button"
      tabIndex={0}
      aria-label={`打开 ${date} 的日记`}
      onClick={() => onOpen?.(item)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen?.(item);
        }
      }}
    >
      <div className="sj-daycard-head">
        <span className="sj-daycard-date">{date}</span>
        {items.length > 1 && (
          <div className="sj-daycard-switch" role="tablist" aria-label="同日分类切换">
            {items.map((it, i) => (
              <button
                key={it.id}
                type="button"
                role="tab"
                aria-selected={i === active}
                className={`sj-daycard-tab${i === active ? " active" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  setActive(i);
                }}
              >
                <span className="sj-cat-dot" style={{ background: it.categoryColor }} />
                {label(it.categoryKey)}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="sj-daycard-body">
        {hasCover &&
          (() => {
            const thumb = thumbSrc(item.coverPath ?? null, item.coverKind);
            return (
              <div className="sj-tl-cover" aria-hidden>
                {thumb ? (
                  <img className="sj-tl-cover__img" src={thumb} alt="" loading="lazy" />
                ) : (
                  <Icon name={COVER_ICON[item.coverKind as string] ?? "image"} size={22} />
                )}
              </div>
            );
          })()}
        <div className="sj-daycard-text">
          {item.title && <div className="sj-tl-title">{item.title}</div>}
          <div className="sj-tl-snippet">{item.snippet}</div>
          {item.mediaCount > 0 && <div className="sj-note">{item.mediaCount} 个媒体</div>}
        </div>
      </div>
    </article>
  );
}
