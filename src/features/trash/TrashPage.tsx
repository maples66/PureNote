import { useCallback, useEffect, useState } from "react";
import { Button, Dialog, EmptyState, Icon, PageHeader, useToast } from "../../components";
import {
  listMemoCategories,
  listMemos,
  listTrash,
  normalizeError,
  purgeEntry,
  purgeMemo,
  restoreEntry,
  restoreMemo,
} from "../../ipc/client";
import type { EntryDTO, MemoCategoryDTO, MemoDTO } from "../../ipc/types";
import { labelOf, useCategories } from "../useCategories";
import type { PageProps } from "../types";
import "../pages.css";
import "./trash.css";

/** YYYY-MM-DD → YYYY年M月D日。 */
function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${y}年${m}月${d}日`;
}
/** 毫秒时间戳 → M月D日。 */
function fmtMs(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

type TrashKind = "diary" | "memo";

/** 回收站：删除的日记/便签保留 30 天，可恢复或彻底删除。 */
export default function TrashPage({ onNavigate }: PageProps) {
  const toast = useToast();
  const categories = useCategories();
  const [kind, setKind] = useState<TrashKind>("diary");
  const [items, setItems] = useState<EntryDTO[] | null>(null);
  const [memoItems, setMemoItems] = useState<MemoDTO[] | null>(null);
  const [memoCats, setMemoCats] = useState<MemoCategoryDTO[]>([]);
  const [pendingPurge, setPendingPurge] = useState<{ kind: TrashKind; id: string; title: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const available = true; // 网页预览注入演示数据；APK(Tauri) 走真实后端

  const load = useCallback(() => {
    setFailed(false);
    if (kind === "memo") {
      listMemos("trash", null, null)
        .then(setMemoItems)
        .catch(() => {
          setMemoItems([]);
          setFailed(true);
          toast("回收站读取失败", "error");
        });
    } else {
      listTrash()
        .then(setItems)
        .catch(() => {
          setItems([]);
          setFailed(true);
          toast("回收站读取失败", "error");
        });
    }
  }, [kind, toast]);

  useEffect(() => {
    if (!available) {
      setItems([]);
      setMemoItems([]);
      return;
    }
    load();
  }, [available, load]);

  useEffect(() => {
    listMemoCategories()
      .then(setMemoCats)
      .catch(() => {});
  }, []);

  const count = kind === "memo" ? memoItems?.length ?? 0 : items?.length ?? 0;
  const loading = kind === "memo" ? memoItems === null : items === null;
  const empty = kind === "memo" ? (memoItems?.length ?? 0) === 0 : (items?.length ?? 0) === 0;

  const doRestore = async (id: string) => {
    setBusy(true);
    try {
      if (kind === "memo") await restoreMemo(id);
      else await restoreEntry(id);
      load();
      toast(kind === "memo" ? "已恢复到备忘录" : "已恢复到时光轴");
    } catch {
      toast("恢复失败", "error");
    } finally {
      setBusy(false);
    }
  };

  const doPurge = async () => {
    if (!pendingPurge) return;
    setBusy(true);
    try {
      if (pendingPurge.kind === "memo") await purgeMemo(pendingPurge.id);
      else await purgeEntry(pendingPurge.id);
      setPendingPurge(null);
      load();
      toast("已彻底删除");
    } catch (e) {
      toast(`删除失败：${normalizeError(e).message}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const memoCatLabel = (key: string | null) =>
    key ? memoCats.find((c) => c.key === key)?.label ?? "未分类" : "未分类";

  return (
    <section className="sj-page sj-page--sub sj-trash-page">
      <PageHeader
        title="回收站"
        subtitle="删除的内容保留 30 天，可恢复或彻底删除。"
        actions={
          <div className="sj-trash-switch" role="tablist">
            <button className={kind === "diary" ? "on" : ""} onClick={() => setKind("diary")}>
              日记
            </button>
            <button className={kind === "memo" ? "on" : ""} onClick={() => setKind("memo")}>
              备忘录
            </button>
            {count > 0 && <span className="sj-phead__note">共 {count} 条</span>}
          </div>
        }
      />

      <div className="sj-subscroll">
        <div className="sj-subinner sj-trash__inner">
          {failed ? (
            <EmptyState
              icon="trash"
              title="回收站暂时读不到"
              description="请稍后再试，数据不会丢失。"
              action={
                <Button variant="secondary" onClick={load}>
                  重试
                </Button>
              }
            />
          ) : loading ? (
            <div className="sj-trash-loading" aria-busy="true">
              正在读取回收站…
            </div>
          ) : empty ? (
            <EmptyState
              icon="trash"
              title="回收站是空的"
              description={kind === "memo" ? "删除的便签会先进入这里，30 天内可恢复。" : "删除的日记会先进入这里，30 天内可恢复。"}
              action={
                <Button variant="primary" onClick={() => onNavigate(kind === "memo" ? "memo" : "write")}>
                  {kind === "memo" ? "去写便签" : "去写日记"}
                </Button>
              }
            />
          ) : kind === "memo" ? (
            <div className="sj-trash-list">
              {(memoItems ?? []).map((t) => (
                <article key={t.id} className="sj-trash-card">
                  <div className="sj-trash-card__main">
                    <div className="sj-trash-card__meta">
                      <span className="sj-trash-card__date">{fmtMs(t.updatedAt)}</span>
                      <span className="sj-trash-card__cat">{memoCatLabel(t.categoryKey)}</span>
                    </div>
                    <h3 className="sj-trash-card__title">{t.title || "无标题"}</h3>
                  </div>
                  <div className="sj-trash-card__acts">
                    <Button variant="secondary" disabled={busy} onClick={() => void doRestore(t.id)}>
                      <Icon name="restore" size={15} /> 恢复
                    </Button>
                    <Button
                      variant="ghost"
                      className="sj-danger-ghost"
                      disabled={busy}
                      onClick={() => setPendingPurge({ kind: "memo", id: t.id, title: t.title || "无标题" })}
                    >
                      <Icon name="trash" size={15} /> 删除
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="sj-trash-list">
              {(items ?? []).map((t) => {
                const cat = categories.find((c) => c.key === t.categoryKey);
                return (
                  <article key={t.id} className="sj-trash-card">
                    <div className="sj-trash-card__main">
                      <div className="sj-trash-card__meta">
                        <span className="sj-trash-card__date">{fmtDate(t.entryDate)}</span>
                        <span className="sj-trash-card__cat">
                          <span
                            className="sj-cat-dot"
                            style={{ background: cat?.color ?? "var(--sj-cat-custom)" }}
                            aria-hidden
                          />
                          {labelOf(categories, t.categoryKey)}
                        </span>
                        {typeof t.wordCount === "number" && <span>{t.wordCount} 字</span>}
                      </div>
                      <h3 className="sj-trash-card__title">{t.title || "无标题"}</h3>
                    </div>
                    <div className="sj-trash-card__acts">
                      <Button variant="secondary" disabled={busy} onClick={() => void doRestore(t.id)}>
                        <Icon name="restore" size={15} /> 恢复
                      </Button>
                      <Button
                        variant="ghost"
                        className="sj-danger-ghost"
                        disabled={busy}
                        onClick={() => setPendingPurge({ kind: "diary", id: t.id, title: t.title || "无标题" })}
                      >
                        <Icon name="trash" size={15} /> 删除
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Dialog
        open={!!pendingPurge}
        onClose={() => setPendingPurge(null)}
        title={pendingPurge?.kind === "memo" ? "彻底删除这条便签？" : "彻底删除这篇日记？"}
        description={`「${pendingPurge?.title ?? ""}」将从本机永久删除，无法恢复。`}
        footer={
          <>
            <Button onClick={() => setPendingPurge(null)}>取消</Button>
            <Button variant="destructive" loading={busy} onClick={() => void doPurge()}>
              彻底删除
            </Button>
          </>
        }
      />
    </section>
  );
}
