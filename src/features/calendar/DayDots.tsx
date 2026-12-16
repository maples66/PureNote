/**
 * 日历某日的分类色点（最多 3 个 + N）与媒体标记。纯表现组件，便于单测。
 * 见 design-spec §5.3：色点最多 3 个，其余以 +N 表示。
 */
import Icon from "../../components/Icon";

export interface DayDotsProps {
  dots: { key: string; color: string }[];
  extra: number;
  hasMedia?: boolean;
}

export default function DayDots({ dots, extra, hasMedia }: DayDotsProps) {
  const shown = dots.slice(0, 3);
  return (
    <span className="sj-daydots" aria-hidden>
      {shown.map((d) => (
        <i key={d.key} className="sj-daydot" style={{ background: d.color }} />
      ))}
      {extra > 0 && <b className="sj-daydot-more">{`+${extra}`}</b>}
      {hasMedia && <em className="sj-daymedia" title="含媒体" />}
    </span>
  );
}

/** 某日媒体标准信息：去重后的 图片/音频/视频 图标（与移动端一致，置于日期数字上方居中）。始终占位以对齐数字。 */
export function DayMediaKinds({ kinds }: { kinds: (string | null | undefined)[] }) {
  const set = Array.from(new Set(kinds.filter((k): k is string => !!k)));
  return (
    <span className="sj-cl-media" aria-hidden>
      {set.map((k) => (
        <Icon key={k} name={k === "video" ? "video" : k === "audio" ? "mic" : "image"} size={11} />
      ))}
    </span>
  );
}
