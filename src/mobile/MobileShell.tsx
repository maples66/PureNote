import { useRef, type ReactNode } from "react";
import Icon from "../components/Icon";
import { useToast } from "../components";
import type { ViewId } from "../components/AppShell";
import type { Route } from "../features/types";
import { useAndroidBack } from "./useAndroidBack";
import { dispatchBack } from "./backStack";
import "./mobile.css";

const TABS: { id: ViewId; label: string; icon: string }[] = [
  { id: "write", label: "写日记", icon: "pen-line" },
  { id: "memo", label: "备忘录", icon: "archive-scrolls" },
  { id: "timeline", label: "时光轴", icon: "list" },
  { id: "calendar", label: "日历", icon: "calendar-days" },
  { id: "mine", label: "我的", icon: "user" },
];

const SUBVIEWS = new Set<ViewId>(["settings", "stats", "trash"]);

export interface MobileShellProps {
  view: ViewId;
  onNavigate: (v: ViewId, r?: Route) => void;
  children: ReactNode;
}

/** 移动优先外壳：全屏内容 + 底部 Tab + 安全区（刘海/手势条）。
 *  主 Tab 页内容由各页自带标题；子页只保留左上浮动返回图标，不显示界面名。 */
export default function MobileShell({ view, onNavigate, children }: MobileShellProps) {
  const isSub = SUBVIEWS.has(view);
  const toast = useToast();
  const lastBack = useRef(0);

  useAndroidBack(() => {
    // 1) 先交给打开的弹层 / 子处理器消费
    if (dispatchBack()) return true;
    // 2) 子视图（设置/统计/回收站）返回到「我的」
    if (isSub) {
      onNavigate("mine");
      return true;
    }
    // 3) 主界面：双击返回退出（3 秒内第二次才真正退出）
    const now = Date.now();
    if (now - lastBack.current < 3000) return false;
    lastBack.current = now;
    toast("再按一次返回退出应用", "default");
    return true;
  });

  return (
    <div className="sj-mobile">
      {isSub && (
        <button
          type="button"
          className="sj-m-floatback"
          aria-label="返回"
          onClick={() => onNavigate("mine")}
        >
          <Icon name="chevron-left" size={24} />
        </button>
      )}

      <main className="sj-m-body" data-view={view}>
        {children}
      </main>

      <nav className="sj-m-tabs" aria-label="主导航">
        {TABS.map((t) => {
          const active = view === t.id || (t.id === "mine" && isSub);
          return (
            <button
              key={t.id}
              type="button"
              className={"sj-m-tab" + (active ? " is-active" : "")}
              aria-label={t.label}
              aria-current={active ? "page" : undefined}
              onClick={() => onNavigate(t.id)}
            >
              <Icon name={t.icon} size={24} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
