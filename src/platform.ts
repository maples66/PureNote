/** 运行平台判定：移动端使用独立的移动优先 UI，桌面/普通网页使用 PC 外壳。 */

/** 是否应渲染「移动 App 外壳」。
 *  - Tauri Android/iOS（UA 含 android/iphone/ipad/ipod/mobile）
 *  - 或网页预览强制开关 `?mobile=1`（便于在浏览器里验证移动 UI）
 *  桌面浏览器默认 UA 不含 mobile，走 PC 壳。 */
export function isMobileUI(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/android|iphone|ipad|ipod|mobile/i.test(ua)) return true;
  try {
    return new URLSearchParams(window.location.search).get("mobile") === "1";
  } catch {
    return false;
  }
}
