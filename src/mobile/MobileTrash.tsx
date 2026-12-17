import { useEffect, useMemo, useState } from "react";
import { Button, Icon, Sheet, useToast } from "../components";
import {
  listMemoCategories,
  listMemos,
  listTrash,
  purgeEntry,
  purgeMemo,
  restoreEntry,
  restoreMemo,
} from "../ipc/client";
import type { EntryDTO, MemoCategoryDTO, MemoDTO } from "../ipc/types";
import { useCategories } from "../features/useCategories";
import type { PageProps } from "../features/types";
import "./mobile-trash.css";

const pad2 = (n: number) => String(n).padStart(2, "0");
function msToIso(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function fmtDate(s: string) {
  const d = new Date(s);
  if (isNaN(+d)) return s;
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
}
/** 距自动清理还剩多少天（30 天保留期）。 */
function daysLeft(deletedAt: number | null): number {
  if (deletedAt == null) return 30;
  return Math.max(0, 30 - Math.floor((Date.now() - deletedAt) / 86_400_000));
}
/** 从 TipTap JSON 提取纯文本用于日记预览。 */
function textFromBody(bodyJson: string): string {
  try {
    const doc: unknown = JSON.parse(bodyJson);
    const parts: string[] = [];
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      const n = node as { text?: unknown; content?: unknown; type?: unknown };
      if (typeof n.text === "string") parts.push(n.text);
      if (Array.isArray(n.content)) n.content.forEach(walk);
      if (n.type === "paragraph" || n.type === "heading") parts.push("\n");
    };
    walk(doc);
    return parts
      .join("")
      .replace(/\s*\n+\s*/g, " ")
      .trim();
  } catch {
    return "";
  }
}

type TrashKind = "diary" | "memo";
type FilterKind = "all" | TrashKind;

interface TrashItem {
  key: string;
  kind: TrashKind;
  id: string;
  title: string;
  preview: string;
  categoryLabel: string;
  categoryColor: string | null;
  originalDate: string;
  deletedAt: number | null;
}

/** 移动端回收站：交互对齐 PC 端——全部 / 日记 / 备忘录 分类筛选（带计数），恢复 / 彻底删除 / 清空回收站。 */
export default function MobileTrash(_p: PageProps) {
  const toast = useToast();
  const categories = useCategories();
  const [entries, setEntries] = useState<EntryDTO[] | null>(null);
  const [memoItems, setMemoItems] = useState<MemoDTO[] | null>(null);
  const [memoCats, setMemoCats] = useState<MemoCategoryDTO[]>([]);
  const [filter, setFilter] = useState<FilterKind>("all");
  const [confirm, setConfirm] = useState<
    { type: "purge"; items: TrashItem[] } | { type: "clear" } | null
  >(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    Promise.all([listTrash(), listMemos("trash", null, null)])
      .then(([es, ms]) => {
        setEntries(es);
        setMemoItems(ms);
      })
      .catch(() => toast("回收站加载失败", "error"));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    listMemoCategories()
      .then(setMemoCats)
      .catch(() => {});
  }, []);

  const all = useMemo<TrashItem[]>(() => {
    const out: TrashItem[] = [];
    for (const e of entries ?? []) {
      const cat = categories.find((c) => c.key === e.categoryKey);
      out.push({
        key: `diary:${e.id}`,
        kind: "diary",
        id: e.id,
        title: e.title || "无标题",
        preview: textFromBody(e.bodyJson),
        categoryLabel: cat?.label ?? "未分类",
        categoryColor: cat?.color ?? null,
        originalDate: e.entryDate,
        deletedAt: e.deletedAt,
      });
    }
    for (const m of memoItems ?? []) {
      const cat = memoCats.find((c) => c.key === m.categoryKey);
      out.push({
        key: `memo:${m.id}`,
        kind: "memo",
        id: m.id,
        title: m.title || "无标题",
        preview: (m.plainText || "").trim(),
        categoryLabel: cat?.label ?? "未分类",
        categoryColor: cat?.color ?? null,
        originalDate: msToIso(m.createdAt),
        deletedAt: m.deletedAt,
      });
    }
    return out.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
  }, [entries, memoItems, categories, memoCats]);

  const counts = useMemo(
    () => ({
      all: all.length,
      diary: all.filter((i) => i.kind === "diary").length,
      memo: all.filter((i) => i.kind === "memo").length,
    }),
    [all],
  );

  const visible = useMemo(
    () => (filter === "all" ? all : all.filter((i) => i.kind === filter)),
    [all, filter],
  );

  const loading = entries === null || memoItems === null;
  const hasAny = all.length > 0;

  const restoreOne = async (item: TrashItem) => {
    try {
      if (item.kind === "memo") await restoreMemo(item.id);
      else await restoreEntry(item.id);
      toast(item.kind === "memo" ? "已恢复到备忘录" : "已恢复到时光轴", "success");
      load();
    } catch {
      toast("恢复失败", "error");
    }
  };

  const doPurge = async () => {
    if (!confirm) return;
    const targets = confirm.type === "clear" ? all : confirm.items;
    if (!targets.length) return;
    setBusy(true);
    let ok = 0;
    for (const t of targets) {
      try {
        if (t.kind === "memo") await purgeMemo(t.id);
        else await purgeEntry(t.id);
        ok += 1;
      } catch {
        /* 跳过失败项 */
      }
    }
    setBusy(false);
    setConfirm(null);
    load();
    if (confirm.type === "clear") {
      toast(ok > 0 ? `已清空回收站（${ok} 项）` : "清空失败", ok > 0 ? "success" : "error");
    } else {
      toast(targets.length === 1 && ok === 1 ? "已彻底删除" : `已删除 ${ok} 项`, "success");
    }
  };

  const confirmTitle =
    confirm?.type === "clear"
      ? "清空回收站？"
      : confirm?.items.length === 1
        ? confirm.items[0]?.kind === "memo"
          ? "彻底删除这条备忘录？"
          : "彻底删除这篇日记？"
        : "彻底删除所选内容？";
  const confirmDesc =
    confirm?.type === "clear"
      ? `回收站中的全部 ${all.length} 项内容将被彻底删除，无法恢复。`
      : confirm?.items.length === 1
        ? `「${confirm.items[0]?.title ?? ""}」将被永久删除，无法恢复。`
        : `所选的 ${confirm?.items.length ?? 0} 项内容将被永久删除，无法恢复。`;
  const confirmAction = confirm?.type === "clear" ? "清空回收站" : "彻底删除";

  return (
    <div className="sj-m-trash">
      <h2 className="sj-m-subhead">回收站</h2>

      <div className="sj-m-trash-toolbar">
        <div className="sj-m-trash-filters" role="tablist" aria-label="按类型筛选">
          {(
            [
              ["all", "全部"],
              ["diary", "日记"],
              ["memo", "备忘录"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              className={`sj-m-trash-chip${filter === value ? " on" : ""}`}
              onClick={() => setFilter(value)}
            >
              {label}
              <span className="sj-m-trash-chip__count">{counts[value]}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="sj-m-trash-clear"
          disabled={busy || loading || !hasAny}
          onClick={() => setConfirm({ type: "clear" })}
        >
          <Icon name="trash" size={14} /> 清空回收站
        </button>
      </div>

      {loading ? (
        <div className="sj-m-trash-empty">
          <p>正在读取回收站…</p>
        </div>
      ) : !hasAny ? (
        <div className="sj-m-trash-empty">
          <Icon name="trash" size={40} />
          <p>回收站是空的</p>
          <p className="sj-m-trash-empty__hint">删除的日记与备忘录会先进入这里，30 天内可恢复。</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="sj-m-trash-empty">
          <Icon name="search" size={36} />
          <p>该分类下暂无内容</p>
        </div>
      ) : (
        <div className="sj-m-trash-list">
          {visible.map((it) => (
            <div key={it.key} className="sj-m-trash-item sj-m-card">
              <div className="sj-m-trash-head">
                <span className={`sj-m-trash-badge sj-m-trash-badge--${it.kind}`}>
                  {it.kind === "diary" ? "日记" : "备忘录"}
                </span>
                <span className="sj-m-trash-cat">
                  {it.categoryColor && (
                    <span
                      className="sj-cat-dot"
                      style={{ background: it.categoryColor }}
                      aria-hidden
                    />
                  )}
                  {it.categoryLabel}
                </span>
              </div>
              <div className="sj-m-trash-title">{it.title}</div>
              {it.preview && <div className="sj-m-trash-preview">{it.preview}</div>}
              <div className="sj-m-trash-meta">
                <span>原日期 {fmtDate(it.originalDate)}</span>
                <span className="sj-m-trash-remain">还剩 {daysLeft(it.deletedAt)} 天</span>
              </div>
              <div className="sj-m-trash-foot">
                <Button variant="ghost" onClick={() => void restoreOne(it)}>
                  <Icon name="restore" size={15} /> 恢复
                </Button>
                <Button
                  variant="ghost"
                  className="sj-m-danger"
                  onClick={() => setConfirm({ type: "purge", items: [it] })}
                >
                  <Icon name="trash" size={15} /> 删除
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Sheet open={!!confirm} onClose={() => setConfirm(null)} title={confirmTitle}>
        <p className="sj-m-sheet-txt">{confirmDesc}</p>
        <div className="sj-m-sheet-acts">
          <Button variant="ghost" block onClick={() => setConfirm(null)}>
            取消
          </Button>
          <Button variant="destructive" block loading={busy} onClick={() => void doPurge()}>
            {confirmAction}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
