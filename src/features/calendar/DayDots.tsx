/**
 * 日历某日的分类色点（最多 3 个 + N）与媒体标记。纯表现组件，便于单测。
 * 见 design-spec §5.3：色点最多 3 个，其余以 +N 表示。
 */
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
