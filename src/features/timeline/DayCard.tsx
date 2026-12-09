import { useState } from "react";
import { Icon } from "../../components";
import type { TimelineEntryDTO } from "../../ipc/types";

const COVER_ICON: Record<string, string> = { video: "video", image: "image", audio: "headphones" };

export interface DayCardProps {
  date: string;
  items: TimelineEntryDTO[];
  onOpen?: (id: string) => void;
}

/**
 * 时间轴单日卡片：同日多分类通过卡片内切换查看；切换后卡片高度稳定（固定 min-height，design-spec §5.2）。
 */
export default function DayCard({ date, items, onOpen }: DayCardProps) {
  const [active, setActive] = useState(0);
  const item = items[Math.min(active, items.length - 1)]!;
  const hasCover = !!item.coverKind;

  return (
    <article className="sj-daycard" onClick={() => onOpen?.(item.id)}>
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
                {it.categoryKey}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="sj-daycard-body">
        {hasCover && (
          <div className="sj-tl-cover" aria-hidden>
            <Icon name={COVER_ICON[item.coverKind as string] ?? "image"} size={22} />
          </div>
        )}
        <div className="sj-daycard-text">
          {item.title && <div className="sj-tl-title">{item.title}</div>}
          <div className="sj-tl-snippet">{item.snippet}</div>
          {item.mediaCount > 0 && <div className="sj-note">{item.mediaCount} 个媒体</div>}
        </div>
      </div>
    </article>
  );
}
