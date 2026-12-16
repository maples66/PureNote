import { Icon } from "../components";
import type { ViewId } from "../components/AppShell";
import type { PageProps, Route } from "../features/types";
import "./mobile-mine.css";

const ROWS: { icon: string; label: string; hint: string; to: ViewId; section?: string }[] = [
  {
    icon: "pen-line",
    label: "外观与写作",
    hint: "主题 · 字号 · 题记",
    to: "settings",
    section: "appearance",
  },
  { icon: "chart-column", label: "统计", hint: "写作足迹", to: "stats" },
  { icon: "trash", label: "回收站", hint: "30 天内可恢复", to: "trash" },
  {
    icon: "storage-box",
    label: "备份与云存储",
    hint: "本地 · 导出 · 诊断",
    to: "settings",
    section: "backup",
  },
  { icon: "lock", label: "应用锁", hint: "PIN 保护", to: "settings", section: "lock" },
];

/** 移动端「我的」聚合页：每个入口进入各自独立的设置子页。 */
export default function MobileMine({ onNavigate }: PageProps) {
  return (
    <div className="sj-m-mine">
      <div className="sj-m-mine-hero">
        <span className="sj-m-mine-logo">
          <Icon name="feather" size={40} />
        </span>
        <div>
          <strong>素笺</strong>
          <span>本地优先 · 私人日记</span>
        </div>
      </div>

      <div className="sj-m-section">
        <div className="sj-m-group">
          {ROWS.map((r, i) => (
            <button
              key={i}
              type="button"
              className="sj-m-list-item"
              onClick={() =>
                onNavigate(r.to, r.section ? ({ section: r.section } as Route) : undefined)
              }
            >
              <span className="sj-m-mine-ic">
                <Icon name={r.icon} size={22} />
              </span>
              <span className="sj-m-mine-txt">
                <strong>{r.label}</strong>
                <em>{r.hint}</em>
              </span>
              <span className="sj-m-chevron">
                <Icon name="chevron-right" size={18} />
              </span>
            </button>
          ))}
        </div>
      </div>

      <p className="sj-m-mine-foot">素笺 PureNote · v0.1.0</p>
    </div>
  );
}
