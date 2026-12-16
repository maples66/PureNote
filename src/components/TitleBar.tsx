import { useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "../ipc/client";
import "./TitleBar.css";

/** Tauri startResizeDragging 的方向值（Rust 侧按枚举名反序列化，必须使用帕斯卡命名）。 */
type ResizeDir = "North" | "South" | "East" | "West" | "NorthEast" | "NorthWest" | "SouthEast" | "SouthWest";

/** 跟踪窗口最大化状态（非 Tauri 环境恒为 false）。 */
function useMaximized(): boolean {
  const [max, setMax] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const w = getCurrentWindow();
    w.isMaximized()
      .then((m) => alive && setMax(m))
      .catch(() => {});
    let unlisten: (() => void) | undefined;
    w.onResized(() => {
      w.isMaximized()
        .then((m) => alive && setMax(m))
        .catch(() => {});
    })
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);
  return max;
}

/** 无边框窗口的自绘标题栏（覆盖在内容顶部）：拖拽 + 双击最大化 + 窗口按钮 + 8 向缩放手柄。
 *  透明背景、不占布局高度、不显示应用名，避免顶部出现「凸出的线」和重复品牌。 */
function TitleBar({ max }: { max: boolean }) {
  const act = (fn: (w: ReturnType<typeof getCurrentWindow>) => Promise<unknown>) => {
    if (!isTauri()) return;
    try {
      fn(getCurrentWindow()).catch(() => {});
    } catch {
      /* 非桌面环境忽略 */
    }
  };
  const resize = (dir: ResizeDir) => (e: React.PointerEvent) => {
    if (!isTauri()) return;
    e.preventDefault();
    try {
      getCurrentWindow()
        .startResizeDragging(dir)
        .catch(() => {});
    } catch {
      /* ignore */
    }
  };

  return (
    <>
      <div
        className="sj-titlebar"
        onDoubleClick={() => act((w) => w.toggleMaximize())}
      >
        <span className="sj-titlebar-fill" data-tauri-drag-region />
        <div className="sj-titlebar-actions" onDoubleClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="sj-tb-btn"
            aria-label="最小化"
            title="最小化"
            onClick={() => act((w) => w.minimize())}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
          </button>
          <button
            type="button"
            className="sj-tb-btn"
            aria-label={max ? "还原" : "最大化"}
            title={max ? "还原" : "最大化"}
            onClick={() => act((w) => w.toggleMaximize())}
          >
            {max ? (
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <path
                  d="M4 2.5h5.5V8M2.5 4H8v5.5H2.5z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <rect
                  x="2.5"
                  y="2.5"
                  width="7"
                  height="7"
                  rx="1"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.2"
                />
              </svg>
            )}
          </button>
          <button
            type="button"
            className="sj-tb-btn sj-tb-close"
            aria-label="关闭"
            title="关闭"
            onClick={() => act((w) => w.close())}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path
                d="M3 3l6 6M9 3l-6 6"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </div>

      {/* 8 向缩放手柄（无边框窗口需自绘）；挂在窗口容器上，才能覆盖整条窗口边缘。 */}
      <div className="sj-rz sj-rz-n" onPointerDown={resize("North")} />
      <div className="sj-rz sj-rz-s" onPointerDown={resize("South")} />
      <div className="sj-rz sj-rz-w" onPointerDown={resize("West")} />
      <div className="sj-rz sj-rz-e" onPointerDown={resize("East")} />
      <div className="sj-rz sj-rz-nw" onPointerDown={resize("NorthWest")} />
      <div className="sj-rz sj-rz-ne" onPointerDown={resize("NorthEast")} />
      <div className="sj-rz sj-rz-sw" onPointerDown={resize("SouthWest")} />
      <div className="sj-rz sj-rz-se" onPointerDown={resize("SouthEast")} />
    </>
  );
}

/** 窗口框架：透明圆角容器 + 自绘标题栏 + 内容体。 */
export function WindowFrame({ children }: { children: ReactNode }) {
  const max = useMaximized();
  return (
    <div className={"sj-window" + (max ? " is-max" : "")}>
      <TitleBar max={max} />
      <div className="sj-window-body">{children}</div>
    </div>
  );
}

export default TitleBar;
