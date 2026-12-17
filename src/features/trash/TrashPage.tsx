import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Dialog, EmptyState, Icon, IconButton, PageHeader, useToast } from "../../components";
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
import { dateFromIso, lunarOf } from "../editor/lunar";
import { labelOf, useCategories } from "../useCategories";
import type { PageProps } from "../types";
import "../pages.css";
import "./trash.css";

type TrashKind = "diary" | "memo";
type FilterKind = "all" | TrashKind;
type SortKey = "recent" | "oldest" | "date" | "title";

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

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 毫秒时间戳 → YYYY-MM-DD。 */
function msToIso(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 毫秒时间戳 → YYYY-MM-DD HH:mm。 */
function fmtDeleted(ms: number | null): string {
  if (ms == null) return "未知时间";
  const d = new Date(ms);
  return `${msToIso(ms)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 距自动清理还剩多少天（30 天保留期）。 */
function daysLeft(deletedAt: number | null): number {
  if (deletedAt == null) return 30;
  return Math.max(0, 30 - Math.floor((Date.now() - deletedAt) / 86_400_000));
}

/** 从 TipTap JSON 中提取纯文本，用于卡片正文预览；容错空对象与非法 JSON。 */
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
    return parts.join("").replace(/\s*\n+\s*/g, " ").trim();
  } catch {
    return "";
  }
}

/** 回收站：删除的日记与备忘录保留 30 天，可恢复或彻底删除。 */
export default function TrashPage({ onNavigate }: PageProps) {
  const toast = useToast();
  const categories = useCategories();
  const [entries, setEntries] = useState<EntryDTO[] | null>(null);
  const [memos, setMemos] = useState<MemoDTO[] | null>(null);
  const [memoCats, setMemoCats] = useState<MemoCategoryDTO[]>([]);
  const [filter, setFilter] = useState<FilterKind>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ type: "purge"; items: TrashItem[] } | { type: "clear" } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const allRef = useRef<HTMLInputElement>(null);
  const available = true; // 网页预览注入演示数据；APK(Tauri) 走真实后端

  const load = useCallback(() => {
    setFailed(false);
    Promise.all([listTrash(), listMemos("trash", null, null)])
      .then(([entryList, memoList]) => {
        setEntries(entryList);
        setMemos(memoList);
      })
      .catch(() => {
        setEntries([]);
        setMemos([]);
        setFailed(true);
        toast("回收站读取失败", "error");
      });
  }, [toast]);

  useEffect(() => {
    if (!available) {
      setEntries([]);
      setMemos([]);
      return;
    }
    load();
  }, [available, load]);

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
        categoryLabel: labelOf(categories, e.categoryKey),
        categoryColor: cat?.color ?? null,
        originalDate: e.entryDate,
        deletedAt: e.deletedAt,
      });
    }
    for (const m of memos ?? []) {
      const cat = memoCats.find((c) => c.key === m.categoryKey);
      out.push({
        key: `memo:${m.id}`,
        kind: "memo",
        id: m.id,
        title: m.title || "无标题",
        preview: m.plainText.trim(),
        categoryLabel: cat?.label ?? "未分类",
        categoryColor: cat?.color ?? null,
        originalDate: msToIso(m.createdAt),
        deletedAt: m.deletedAt,
      });
    }
    return out;
  }, [entries, memos, categories, memoCats]);

  const counts = useMemo(
    () => ({
      all: all.length,
      diary: all.filter((i) => i.kind === "diary").length,
      memo: all.filter((i) => i.kind === "memo").length,
    }),
    [all],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = all.filter((item) => {
      if (filter !== "all" && item.kind !== filter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.preview.toLowerCase().includes(q) ||
        item.categoryLabel.toLowerCase().includes(q)
      );
    });
    const byDeleted = (a: TrashItem, b: TrashItem) => (a.deletedAt ?? 0) - (b.deletedAt ?? 0);
    list.sort((a, b) => {
      if (sort === "oldest") return byDeleted(a, b);
      if (sort === "date") return b.originalDate.localeCompare(a.originalDate);
      if (sort === "title") return a.title.localeCompare(b.title, "zh-Hans-CN");
      return byDeleted(b, a);
    });
    return list;
  }, [all, filter, query, sort]);

  const selectedVisible = useMemo(() => visible.filter((i) => selected.has(i.key)), [visible, selected]);
  const allSelected = visible.length > 0 && selectedVisible.length === visible.length;
  const someSelected = selectedVisible.length > 0 && !allSelected;

  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = someSelected;
  }, [someSelected, allSelected]);

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const i of visible) next.delete(i.key);
      } else {
        for (const i of visible) next.add(i.key);
      }
      return next;
    });
  };

  const removeFromSelection = (targets: TrashItem[]) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const t of targets) next.delete(t.key);
      return next;
    });
  };

  const restoreTargets = async (targets: TrashItem[]) => {
    if (!targets.length) return;
    setBusy(true);
    let ok = 0;
    let fail = 0;
    for (const t of targets) {
      try {
        if (t.kind === "memo") await restoreMemo(t.id);
        else await restoreEntry(t.id);
        ok += 1;
      } catch {
        fail += 1;
      }
    }
    setBusy(false);
    removeFromSelection(targets);
    load();
    if (targets.length === 1) {
      const t = targets[0] as TrashItem;
      if (fail === 0) toast(t.kind === "memo" ? "已恢复到备忘录" : "已恢复到时光轴");
      else toast("恢复失败", "error");
    } else if (fail === 0) {
      toast(`已恢复 ${ok} 项`);
    } else {
      toast(ok === 0 ? "恢复失败" : `已恢复 ${ok} 项，${fail} 项失败`, "error");
    }
  };

  const purgeTargets = async (targets: TrashItem[]) => {
    if (!targets.length) return;
    setBusy(true);
    let ok = 0;
    let fail = 0;
    let firstError = "";
    for (const t of targets) {
      try {
        if (t.kind === "memo") await purgeMemo(t.id);
        else await purgeEntry(t.id);
        ok += 1;
      } catch (e) {
        fail += 1;
        if (!firstError) firstError = normalizeError(e).message;
      }
    }
    setBusy(false);
    setConfirm(null);
    removeFromSelection(targets);
    load();
    if (targets.length === 1) {
      if (fail === 0) toast("已彻底删除");
      else toast(`删除失败：${firstError}`, "error");
    } else if (fail === 0) {
      toast(`已彻底删除 ${ok} 项`);
    } else {
      toast(ok === 0 ? `删除失败：${firstError}` : `已删除 ${ok} 项，${fail} 项失败`, "error");
    }
  };

  const loading = entries === null || memos === null;
  const hasAny = all.length > 0;

  const clearFilters = () => {
    setFilter("all");
    setQuery("");
  };

  const dialogTitle = !confirm
    ? ""
    : confirm.type === "clear"
      ? "清空回收站？"
      : confirm.items.length === 1
        ? confirm.items[0]?.kind === "memo"
          ? "彻底删除这条备忘录？"
          : "彻底删除这篇日记？"
        : "彻底删除所选内容？";
  const dialogDescription = !confirm
    ? ""
    : confirm.type === "clear"
      ? `回收站中的全部 ${all.length} 项内容将被彻底删除，无法恢复。`
      : confirm.items.length === 1
        ? `「${confirm.items[0]?.title ?? ""}」将从本机永久删除，无法恢复。`
        : `所选的 ${confirm.items.length} 项内容将从本机永久删除，无法恢复。`;

  return (
    <section className="sj-page sj-page--sub sj-trash-page">
      <PageHeader
        title="回收站"
        subtitle={
          <span className="sj-trash-sub">
            <Icon name="clock" size={15} />
            删除的日记与备忘录会保留 30 天，到期自动清理
          </span>
        }
        actions={
          <Button
            variant="secondary"
            className="sj-trash-clear"
            disabled={busy || loading || !hasAny}
            onClick={() => setConfirm({ type: "clear" })}
          >
            <Icon name="trash" size={15} /> 清空回收站
          </Button>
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
          ) : !hasAny ? (
            <EmptyState
              icon="trash"
              title="回收站是空的"
              description="删除的日记与备忘录会先进入这里，30 天内可恢复。"
              action={
                <Button variant="primary" onClick={() => onNavigate("write")}>
                  去写日记
                </Button>
              }
            />
          ) : (
            <>
              <div className="sj-trash-toolbar">
                <div className="sj-trash-filters" role="group" aria-label="按类型筛选">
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
                      className={`sj-trash-filter${filter === value ? " is-active" : ""}`}
                      aria-pressed={filter === value}
                      onClick={() => setFilter(value)}
                    >
                      {label}
                      <span className="sj-trash-filter__count">{counts[value]}</span>
                    </button>
                  ))}
                </div>
                <div className="sj-trash-tools">
                  <div className="sj-trash-search">
                    <Icon name="search" size={15} className="sj-trash-search__icon" />
                    <input
                      type="search"
                      className="sj-input sj-trash-search__input"
                      placeholder="搜索已删除内容..."
                      aria-label="搜索已删除内容"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  <div className="sj-trash-sort">
                    <select
                      className="sj-input sj-trash-sort__select"
                      aria-label="排序方式"
                      value={sort}
                      onChange={(e) => setSort(e.target.value as SortKey)}
                    >
                      <option value="recent">最近删除</option>
                      <option value="oldest">最早删除</option>
                      <option value="date">原日期从新到旧</option>
                      <option value="title">按标题</option>
                    </select>
                    <Icon name="chevron-down" size={14} className="sj-trash-sort__chevron" />
                  </div>
                </div>
              </div>

              {visible.length === 0 ? (
                <EmptyState
                  icon="search"
                  title="没有匹配的内容"
                  description="换个关键词或调整筛选条件试试。"
                  action={
                    <Button variant="secondary" onClick={clearFilters}>
                      清除筛选
                    </Button>
                  }
                />
              ) : (
                <>
                  <div className="sj-trash-selbar">
                    <label className="sj-trash-all">
                      <input
                        ref={allRef}
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleAll}
                        aria-label="全选"
                      />
                      <span>全选</span>
                    </label>
                    {selectedVisible.length > 0 && (
                      <>
                        <span className="sj-trash-selbar__count">已选 {selectedVisible.length} 项</span>
                        <div className="sj-trash-selbar__acts">
                          <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() => void restoreTargets(selectedVisible)}
                          >
                            <Icon name="restore" size={15} /> 批量恢复
                          </Button>
                          <Button
                            variant="ghost"
                            className="sj-danger-ghost"
                            disabled={busy}
                            onClick={() => setConfirm({ type: "purge", items: selectedVisible })}
                          >
                            <Icon name="trash" size={15} /> 批量彻底删除
                          </Button>
                          <button
                            type="button"
                            className="sj-trash-selbar__clear"
                            onClick={() => setSelected(new Set())}
                          >
                            取消选择
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="sj-trash-list">
                    {visible.map((item) => {
                      const isSel = selected.has(item.key);
                      const lunar = lunarOf(dateFromIso(item.originalDate));
                      return (
                        <article
                          key={item.key}
                          className={`sj-trash-card${isSel ? " is-selected" : ""}`}
                        >
                          <label className="sj-trash-check">
                            <input
                              type="checkbox"
                              checked={isSel}
                              onChange={() => toggle(item.key)}
                              aria-label={`选择「${item.title}」`}
                            />
                          </label>
                          <div
                            className={`sj-trash-card__icon sj-trash-card__icon--${item.kind}`}
                            aria-hidden
                          >
                            <Icon name={item.kind === "diary" ? "pen-line" : "file-text"} size={18} />
                          </div>
                          <div className="sj-trash-card__main">
                            <div className="sj-trash-card__head">
                              <h3 className="sj-trash-card__title">{item.title}</h3>
                              <span className={`sj-trash-badge sj-trash-badge--${item.kind}`}>
                                {item.kind === "diary" ? "日记" : "备忘录"}
                              </span>
                              <span className="sj-trash-cat">
                                {item.categoryColor && (
                                  <span
                                    className="sj-cat-dot"
                                    style={{ background: item.categoryColor }}
                                    aria-hidden
                                  />
                                )}
                                {item.categoryLabel}
                              </span>
                            </div>
                            {item.preview && (
                              <p className="sj-trash-card__preview">{item.preview}</p>
                            )}
                            <div className="sj-trash-card__meta">
                              <span className="sj-trash-card__meta-item">
                                <Icon name="calendar-days" size={13} />
                                原日期：{item.originalDate}
                                {lunar ? ` · 农历${lunar.lunar}` : ""}
                              </span>
                              <span className="sj-trash-card__meta-item">
                                <Icon name="trash" size={13} />
                                删除于 {fmtDeleted(item.deletedAt)}
                              </span>
                              <span className="sj-trash-remain">
                                还剩 {daysLeft(item.deletedAt)} 天
                              </span>
                            </div>
                          </div>
                          <div className="sj-trash-card__acts">
                            <Button
                              variant="secondary"
                              className="sj-trash-restore"
                              disabled={busy}
                              onClick={() => void restoreTargets([item])}
                            >
                              <Icon name="restore" size={15} /> 恢复
                            </Button>
                            <IconButton
                              icon="trash"
                              label="彻底删除"
                              size={17}
                              className="sj-danger-ghost"
                              disabled={busy}
                              onClick={() => setConfirm({ type: "purge", items: [item] })}
                            />
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>

      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={dialogTitle}
        description={dialogDescription}
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>取消</Button>
            <Button
              variant="destructive"
              loading={busy}
              onClick={() => void purgeTargets(confirm?.type === "clear" ? all : (confirm?.items ?? []))}
            >
              {confirm?.type === "clear" ? "清空回收站" : "彻底删除"}
            </Button>
          </>
        }
      />
    </section>
  );
}
