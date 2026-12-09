import { useEffect, useState } from "react";
import { isTauri } from "../ipc/client";

export interface AsyncData<T> {
  data: T;
  loading: boolean;
  available: boolean;
}

/**
 * 仅在 Tauri 宿主内取真实数据；纯浏览器（Vite dev / 单测）返回空值且不发起调用。
 * 页面据此渲染真实数据或诚实空态，绝不用假数据冒充。
 */
export function useTauriData<T>(
  fetcher: () => Promise<T>,
  deps: unknown[],
  empty: T,
): AsyncData<T> {
  const [data, setData] = useState<T>(empty);
  const [loading, setLoading] = useState(false);
  const available = isTauri();

  useEffect(() => {
    if (!available) {
      setData(empty);
      return;
    }
    let alive = true;
    setLoading(true);
    fetcher()
      .then((d) => alive && (setData(d), setLoading(false)))
      .catch(() => alive && (setData(empty), setLoading(false)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading, available };
}
