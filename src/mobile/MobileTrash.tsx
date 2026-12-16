import { useEffect, useState } from "react";
import { Button, Icon, Sheet, useToast } from "../components";
import { listTrash, purgeEntry, restoreEntry } from "../ipc/client";
import type { EntryDTO } from "../ipc/types";
import { useCategories } from "../features/useCategories";
import type { PageProps } from "../features/types";
import "./mobile-trash.css";

function fmtDate(s: string) {
  const d = new Date(s);
  if (isNaN(+d)) return s;
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}

/** 移动端回收站：恢复 / 彻底删除（底部确认）。 */
export default function MobileTrash(_p: PageProps) {
  const toast = useToast();
  const categories = useCategories();
  const [items, setItems] = useState<EntryDTO[]>([]);
  const [confirm, setConfirm] = useState<EntryDTO | null>(null);

  const load = () => {
    listTrash()
      .then(setItems)
      .catch(() => toast("回收站加载失败", "error"));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const restore = async (id: string) => {
    try {
      await restoreEntry(id);
      toast("已恢复到日记", "success");
      load();
    } catch {
      toast("恢复失败", "error");
    }
  };
  const purge = async () => {
    if (!confirm) return;
    try {
      await purgeEntry(confirm.id);
      toast("已彻底删除", "success");
    } catch {
      toast("删除失败", "error");
    }
    setConfirm(null);
    load();
  };

  return (
    <div className="sj-m-trash">
      <h2 className="sj-m-subhead">回收站</h2>

      {items.length === 0 ? (
        <div className="sj-m-trash-empty">
          <Icon name="trash" size={40} />
          <p>回收站是空的</p>
        </div>
      ) : (
        <div className="sj-m-trash-list">
          {items.map((it) => {
            const cat = categories.find((c) => c.key === it.categoryKey);
            return (
              <div key={it.id} className="sj-m-trash-item sj-m-card">
                <div className="sj-m-trash-head">
                  <span className="sj-m-trash-date">{fmtDate(it.entryDate)}</span>
                  {cat && (
                    <span className="sj-m-trash-cat" style={{ color: cat.color }}>
                      {cat.label}
                    </span>
                  )}
                </div>
                <div className="sj-m-trash-title">{it.title || "无标题"}</div>
                <div className="sj-m-trash-foot">
                  <span className="sj-m-trash-words">{it.wordCount} 字</span>
                  <div className="sj-m-trash-acts">
                    <Button variant="ghost" onClick={() => void restore(it.id)}>
                      恢复
                    </Button>
                    <Button variant="ghost" className="sj-m-danger" onClick={() => setConfirm(it)}>
                      删除
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Sheet open={!!confirm} onClose={() => setConfirm(null)} title="彻底删除？">
        <p className="sj-m-sheet-txt">「{confirm?.title || "无标题"}」将被永久删除，无法恢复。</p>
        <div className="sj-m-sheet-acts">
          <Button variant="ghost" block onClick={() => setConfirm(null)}>
            取消
          </Button>
          <Button variant="destructive" block onClick={() => void purge()}>
            彻底删除
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
