import { useEffect, useRef } from "react";
import { exit, onBackButtonPress } from "@tauri-apps/api/app";
import { isTauri } from "../ipc/client";
import { isMobileUI } from "../platform";

const GUARD = "sj-back-guard";

/**
 * 安卓返回键 / 返回手势路由。为最大兼容性，同时采用两条互补链路：
 *  1) 历史哨兵 + popstate（不依赖 Tauri 原生 back 事件转发，多数场景稳定生效）：
 *     挂载时压入一条哨兵历史，使系统返回先弹出哨兵触发 popstate，由我们接管；处理后重新压入。
 *  2) onBackButtonPress（Tauri 2.9+）：若原生事件可用，注册后系统即不再自行返回/关闭。
 * 两条链路实际互斥（其一生效时另一不触发），用时间戳去重防止重复处理。
 * onBack 返回 true = 已消费（内部返回/提示，保持应用）；返回 false = 退出应用。
 */
export function useAndroidBack(onBack: () => boolean): void {
  const ref = useRef(onBack);
  ref.current = onBack;

  useEffect(() => {
    if (!isTauri() || !isMobileUI()) return;

    let disposed = false;
    let lastAt = 0;

    const doExit = () => {
      // 退出前先移除哨兵，避免遗留脏历史。
      try {
        if (window.history.state && (window.history.state as { [k: string]: unknown })[GUARD]) {
          window.history.back();
        }
      } catch {
        /* ignore */
      }
      void exit(0).catch(() => {});
    };

    // 单次返回处理（两条链路共用，去重）
    const handle = (): boolean => {
      const now = Date.now();
      if (now - lastAt < 350) return true; // 同一次按键的另一链路，忽略
      lastAt = now;
      const consumed = ref.current();
      if (!consumed) doExit();
      return consumed;
    };

    const pushGuard = () => {
      try {
        window.history.pushState({ [GUARD]: true }, "");
      } catch {
        /* ignore */
      }
    };

    // 链路 1：哨兵 + popstate
    pushGuard();
    const onPop = () => {
      const consumed = handle();
      if (consumed) pushGuard(); // 仍留在应用，重新补回哨兵
    };
    window.addEventListener("popstate", onPop);

    // 链路 2：Tauri 原生返回事件（可用时）
    let listener: Awaited<ReturnType<typeof onBackButtonPress>> | undefined;
    onBackButtonPress(() => {
      handle();
    })
      .then((fn) => {
        if (disposed) void fn.unregister();
        else listener = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      window.removeEventListener("popstate", onPop);
      void listener?.unregister();
    };
  }, []);
}
