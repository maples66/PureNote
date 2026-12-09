/**
 * 题记可见性（design-spec §5.1 题记策略）：
 * 用户设置开启、且窗口不过矮（<650px）、且正文未聚焦时才显示。
 */
export function epigraphVisible(
  setting: boolean,
  narrowHeight: boolean,
  bodyFocused: boolean,
): boolean {
  return setting && !narrowHeight && !bodyFocused;
}
