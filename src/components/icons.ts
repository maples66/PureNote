/**
 * 图标注册表：构建期通过 Vite `?raw` 内联交付包的 Lucide 风格 SVG。
 * 与 Icon 组件分离，便于热更新与复用。
 */
const modules = import.meta.glob("../assets/icons/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

export const ICONS: Record<string, string> = Object.fromEntries(
  Object.entries(modules).map(([path, raw]) => {
    const file = path.split("/").pop() ?? path;
    return [file.replace(/\.svg$/, ""), raw];
  }),
);

/** 列出可用图标名（供设置/审查使用）。 */
export function iconNames(): string[] {
  return Object.keys(ICONS).sort();
}

/** 是否存在某个图标。 */
export function hasIcon(name: string): boolean {
  return name in ICONS;
}

/** 取内联 SVG 源码，剥离写死的宽高并替换为 100%，以便 size 精确控制（避免图标溢出按钮盒造成错位）。 */
export function iconMarkup(name: string): string | null {
  const svg = ICONS[name];
  if (!svg) return null;
  return svg.replace(/<svg([^>]*)>/i, (_m, attrs: string) => {
    const cleaned = attrs.replace(/\s+(?:width|height)\s*=\s*"[^"]*"/gi, "");
    return `<svg${cleaned} width="100%" height="100%">`;
  });
}
