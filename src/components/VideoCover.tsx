import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { isTauri, readMediaBytesAt } from "../ipc/client";
import { isMobileUI } from "../platform";

// 同一路径的 blob URL 缓存（虚拟化列表反复挂载时避免重复读取整段视频）。
const BLOB_CACHE = new Map<string, string>();

function initialSrc(path: string | null): string | null {
  if (!path || !isTauri()) return null;
  const cached = BLOB_CACHE.get(path);
  if (cached) return cached;
  return convertFileSrc(path);
}

/**
 * 视频首帧封面：渲染真实的 <video>（静音/无控件/自动定位到第 0 帧），而非 <img>。
 * 移动端额外把视频字节转成 blob URL——安卓 asset 协议不支持 Range，<video> 无法从
 * asset 地址解码首帧；blob 可 seek，能稳定显示封面。桌面仍用 asset 地址（WebView2 支持）。
 */
export default function VideoCover({
  path,
  className,
  onDuration,
}: {
  path: string | null;
  className?: string;
  onDuration?: (seconds: number) => void;
}) {
  const [src, setSrc] = useState<string | null>(() => initialSrc(path));

  useEffect(() => {
    let alive = true;
    setSrc(initialSrc(path));
    if (!path || !isTauri() || !isMobileUI() || BLOB_CACHE.has(path)) return;
    void readMediaBytesAt(path)
      .then((buf) => {
        if (!alive) return;
        const url = URL.createObjectURL(new Blob([buf], { type: "video/mp4" }));
        BLOB_CACHE.set(path, url);
        setSrc(url);
      })
      .catch(() => {
        /* 取字节失败：保留 asset 地址兜底（桌面/支持 Range 的环境仍可显示） */
      });
    return () => {
      alive = false;
    };
  }, [path]);

  if (!src) return null;
  return (
    <video
      className={className}
      src={src}
      muted
      playsInline
      preload="auto"
      onLoadedMetadata={(e) => {
        const d = e.currentTarget.duration;
        if (Number.isFinite(d)) onDuration?.(d);
      }}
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
