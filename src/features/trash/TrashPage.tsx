import { useCallback, useEffect, useState } from "react";
import { Button, EmptyState, useToast } from "../../components";
import { listTrash, purgeEntry, restoreEntry } from "../../ipc/client";
import type { EntryDTO } from "../../ipc/types";
import { labelOf, useCategories } from "../useCategories";
import type { PageProps } from "../types";
import "../pages.css";

/** YYYY-MM-DD → YYYY年M月D日。 */
function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${y}年${m}月${d}日`;
}

/** 回收站：删除的日记保留 30 天，可恢复或彻底删除。作为侧栏独立板块。 */
export default function TrashPage({ onNavigate }: PageProps) {
  const toast = useToast();
  const categories = useCategories();
  const [items, setItems] = useState<EntryDTO[] | null>(null);
  const [pendingPurge, setPendingPurge] = useState<string | null>(null);
  const available = true; // 网页预览注入演示数据；APK(Tauri) 走真实后端

  const load = useCallback(() => {
    listTrash()
      .then(setItems)
      .catch(() => setItems([]));
  }, []);

  useEffect(() => {
    if (available) load();
    else setItems([]);
  }, [available, load]);

  const doRestore = async (id: string) => {
    try {
      await restoreEntry(id);
      load();
      toast("已恢复到时光轴");
    } catch {
      toast("恢复失败", "error");
    }
  };

  const doPurge = async (id: string) => {
    try {
      await purgeEntry(id);
      setPendingPurge(null);
      load();
      toast("已彻底删除");
    } catch (e) {
      toast(`删除失败：${String(e)}`, "error");
    }
  };

  return (
    <section className="sj-page">
      <h1 className="sj-page-title">回收站</h1>
      <p className="sj-page-sub">删除的日记在此保留 30 天，之后自动清除；可随时恢复或彻底删除。</p>

      {!available ? (
        <EmptyState
          icon="trash"
          title="回收站需要在本应用内查看"
          description="你的日记保存在本机，请在桌面/移动端应用中管理。"
          action={
            <Button variant="primary" onClick={() => onNavigate("write")}>
              返回写作
            </Button>
          }
        />
      ) : items === null ? (
        <p className="sj-note">加载中…</p>
      ) : items.length === 0 ? (
        <EmptyState
          icon="trash"
          title="回收站是空的"
          description="删除的日记会先进入这里，30 天内可恢复。"
          action={
            <Button variant="primary" onClick={() => onNavigate("timeline")}>
              去时光轴
            </Button>
          }
        />
      ) : (
        <div className="sj-trash">
          {items.map((t) => (
            <div key={t.id} className="sj-trash-row">
              <span>
                {fmtDate(t.entryDate)} · {labelOf(categories, t.categoryKey)}
                {t.title ? ` · ${t.title}` : ""}
              </span>
              <span className="sj-trash-actions">
                <button type="button" className="sj-cat-del" onClick={() => doRestore(t.id)}>
                  恢复
                </button>
                <button
                  type="button"
                  className="sj-cat-del sj-cat-del--danger"
                  onClick={() => (pendingPurge === t.id ? doPurge(t.id) : setPendingPurge(t.id))}
                >
                  {pendingPurge === t.id ? "确认彻底删除？" : "彻底删除"}
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
