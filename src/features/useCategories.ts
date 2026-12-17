import { useEffect, useState } from "react";
import { isTauri, listCategories } from "../ipc/client";
import { CATEGORIES, type CategoryDef } from "./types";

/**
 * 动态分类（F5）：应用内以后端 `list_categories` 为准（含自定义分类），浏览器预览回退内置。
 * 模块级缓存 + 订阅，使新增/删除分类后各页面即时更新，无需重启。
 */
let cache: CategoryDef[] | null = null;
const subs = new Set<(c: CategoryDef[]) => void>();

function toDefs(
  list: { key: string; label: string; color: string; icon: string; hidden?: boolean }[],
): CategoryDef[] {
  return list.map((c) => ({
    key: c.key,
    label: c.label,
    color: c.color,
    icon: c.icon,
    hidden: !!c.hidden,
  }));
}

/** 从后端刷新分类缓存（新增/删除分类后调用）。 */
export function refreshCategories(): void {
  if (!isTauri()) return;
  listCategories()
    .then((list) => {
      const defs = toDefs(list);
      cache = defs.length ? defs : CATEGORIES;
      for (const f of subs) f(cache);
    })
    .catch(() => undefined);
}

export function useCategories(): CategoryDef[] {
  const [cats, setCats] = useState<CategoryDef[]>(cache ?? CATEGORIES);
  useEffect(() => {
    if (!cache) refreshCategories();
    const f = (c: CategoryDef[]) => setCats(c);
    subs.add(f);
    if (cache) setCats(cache);
    return () => {
      subs.delete(f);
    };
  }, []);
  return cats;
}

/** key → 中文 label 映射（找不到时回退 key 本身）。 */
export function labelOf(cats: CategoryDef[], key: string): string {
  return cats.find((c) => c.key === key)?.label ?? key;
}
