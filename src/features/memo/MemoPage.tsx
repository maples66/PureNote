import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyState, Icon, useToast } from "../../components";
import {
  createMemo,
  deleteMemo,
  listMemoCategories,
  listMemos,
  normalizeError,
  setMemoDone,
} from "../../ipc/client";
import type { MemoCategoryDTO, MemoDTO } from "../../ipc/types";
import MemoEditor from "./MemoEditor";
import { dueBadge, effectiveDone, isRepeating } from "./memoTime";
import "./memo.css";

function countTasks(bodyJson: string): { done: number; total: number } {
  try {
    const j = JSON.parse(bodyJson) as unknown;
    let done = 0;
    let total = 0;
    const walk = (n: unknown) => {
      if (!n || typeof n !== "object") return;
      const node = n as { type?: string; attrs?: { checked?: boolean }; content?: unknown };
      if (node.type === "task_item") {
        total++;
        if (node.attrs?.checked) done++;
      }
      if (Array.isArray(node.content)) node.content.forEach(walk);
    };
    walk(j);
    return { done, total };
  } catch {
    return { done: 0, total: 0 };
  }
}

type DoneFilter = "done" | "undone" | null;

export default function MemoPage() {
  const toast = useToast();
  const [categories, setCategories] = useState<MemoCategoryDTO[]>([]);
  const [memos, setMemos] = useState<MemoDTO[]>([]);
  const [tab, setTab] = useState<string>("all"); // all | fav | cat:<key>
  const [query, setQuery] = useState("");
  const [doneFilter, setDoneFilter] = useState<DoneFilter>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const categoryKey = tab.startsWith("cat:") ? tab.slice(4) : null;
  const view = tab === "fav" ? "fav" : "all";
  const visibleCategories = useMemo(() => categories.filter((c) => !c.hidden), [categories]);

  const refresh = useCallback(async () => {
    try {
      const list = await listMemos(view, categoryKey, query || null);
      setMemos(list);
      setSelectedId((prev) => (prev && list.some((m) => m.id === prev) ? prev : list[0]?.id ?? null));
    } catch (e) {
      toast(normalizeError(e).message || "加载便签失败", "error");
    } finally {
      setLoading(false);
    }
  }, [view, categoryKey, query, toast]);

  useEffect(() => {
    setLoading(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    listMemoCategories()
      .then(setCategories)
      .catch(() => {});
  }, []);

  const catLabel = useCallback(
    (key: string | null) => (key ? categories.find((c) => c.key === key)?.label ?? null : null),
    [categories],
  );

  const onNew = useCallback(async () => {
    try {
      const created = await createMemo(categoryKey);
      setMemos((prev) => [created, ...prev]);
      setSelectedId(created.id);
      if (tab !== "all" && tab !== `cat:${categoryKey}`) setTab(categoryKey ? `cat:${categoryKey}` : "all");
    } catch (e) {
      toast(normalizeError(e).message || "新建失败", "error");
    }
  }, [categoryKey, tab, toast]);

  const onPersisted = useCallback((m: MemoDTO) => {
    setMemos((prev) => {
      const exists = prev.some((x) => x.id === m.id);
      return exists ? prev.map((x) => (x.id === m.id ? m : x)) : [m, ...prev];
    });
  }, []);

  const onToggleDone = useCallback(
    async (m: MemoDTO) => {
      try {
        const updated = await setMemoDone(m.id, !effectiveDone(m));
        onPersisted(updated);
      } catch (e) {
        toast(normalizeError(e).message || "操作失败", "error");
      }
    },
    [onPersisted, toast],
  );

  const onDelete = useCallback(
    async (m: MemoDTO) => {
      try {
        await deleteMemo(m.id);
        setMemos((prev) => prev.filter((x) => x.id !== m.id));
        setSelectedId((prev) => (prev === m.id ? null : prev));
        toast("已移入回收站");
      } catch (e) {
        toast(normalizeError(e).message || "删除失败", "error");
      }
    },
    [toast],
  );

  // 排序：未完成整体在前，已完成一律到末尾；未完成内按 置顶→更新时间。
  const visible = useMemo(() => {
    const now = Date.now();
    const withDone = memos.map((m) => ({ m, done: effectiveDone(m, now) }));
    const filtered = withDone.filter(({ done }) =>
      doneFilter === null ? true : doneFilter === "done" ? done : !done,
    );
    return filtered
      .sort((a, b) => {
        if (a.done !== b.done) return Number(a.done) - Number(b.done);
        if (a.m.pin !== b.m.pin) return Number(b.m.pin) - Number(a.m.pin);
        return b.m.updatedAt - a.m.updatedAt;
      })
      .map((x) => x.m);
  }, [memos, doneFilter]);

  const doneCount = useMemo(() => memos.filter((m) => effectiveDone(m)).length, [memos]);
  const undoneCount = memos.length - doneCount;
  const onCategoryAdded = useCallback((cat: MemoCategoryDTO) => {
    setCategories((prev) => (prev.some((c) => c.key === cat.key) ? prev : [...prev, cat]));
  }, []);

  const selected = useMemo(() => memos.find((m) => m.id === selectedId) ?? null, [memos, selectedId]);

  return (
    <div className="sj-memo">
      <div className="sj-memo-topbar">
        <div className="sj-memo-tabs" role="tablist">
          <button className={tab === "all" ? "on" : ""} onClick={() => setTab("all")}>
            全部
          </button>
          <button className={tab === "fav" ? "on" : ""} onClick={() => setTab("fav")}>
            收藏
          </button>
          {visibleCategories.length > 0 && <span className="sj-memo-tabs-div" />}
          {visibleCategories.map((c) => (
            <button
              key={c.key}
              className={tab === `cat:${c.key}` ? "on" : ""}
              onClick={() => setTab(`cat:${c.key}`)}
            >
              <span className="sj-memo-dot" style={{ background: c.color }} />
              {c.label}
            </button>
          ))}
        </div>
        <div className="sj-memo-topbar-spacer" />
        <label className="sj-memo-search">
          <Icon name="search" size={16} />
          <input placeholder="搜索便签" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <button className="sj-memo-new" onClick={onNew}>
          <Icon name="plus" size={16} /> 新建便签
        </button>
      </div>

      <div className="sj-memo-main">
        <div className="sj-memo-list">
          <div className="sj-memo-filter">
            <button
              className={doneFilter === "undone" ? "sj-memo-chip on" : "sj-memo-chip"}
              onClick={() => setDoneFilter(doneFilter === "undone" ? null : "undone")}
            >
              未完成 <span className="sj-memo-chip-cnt">{undoneCount}</span>
            </button>
            <button
              className={doneFilter === "done" ? "sj-memo-chip on" : "sj-memo-chip"}
              onClick={() => setDoneFilter(doneFilter === "done" ? null : "done")}
            >
              已完成 <span className="sj-memo-chip-cnt">{doneCount}</span>
            </button>
            <span className="sj-memo-list-count">{visible.length} 条</span>
          </div>

          {loading ? (
            <p className="sj-memo-loading">加载中…</p>
          ) : visible.length === 0 ? (
            <EmptyState
              icon="archive-scrolls"
              title={query ? "没有匹配的便签" : doneFilter ? "没有符合条件的便签" : "还没有便签"}
              description={query || doneFilter ? undefined : "点击「新建便签」开始记录。"}
            />
          ) : (
            visible.map((m) => {
              const badge = dueBadge(m);
              const done = effectiveDone(m);
              const t = countTasks(m.bodyJson);
              return (
                <div
                  key={m.id}
                  className={
                    "sj-memo-row" +
                    (done ? " done" : "") +
                    (m.id === selectedId ? " on" : "")
                  }
                  onClick={() => setSelectedId(m.id)}
                >
                  <button
                    type="button"
                    className={done ? "sj-memo-cbx done" : "sj-memo-cbx"}
                    aria-label={done ? "标记未完成" : "标记已完成"}
                    onClick={(e) => {
                      e.stopPropagation();
                      void onToggleDone(m);
                    }}
                  >
                    <Icon name="check" size={12} />
                  </button>
                  <div className="sj-memo-rbody">
                    <div className="sj-memo-r1">
                      {m.pin && <span className="sj-memo-pin">置顶</span>}
                      <span className="sj-memo-rt">{m.title || "无标题"}</span>
                      <span className="sj-memo-rright">
                        {m.fav && <Icon name="bookmark" size={14} label="收藏" className="sj-memo-fav" />}
                        {t.total > 0 && (
                          <span className="sj-memo-prog">
                            {t.done}/{t.total}
                          </span>
                        )}
                        {isRepeating(m.freq) && <Icon name="restore" size={14} label="周期" />}
                      </span>
                    </div>
                    {m.plainText.trim() && <p className="sj-memo-prev">{m.plainText.replace(/\s+/g, " ").slice(0, 60)}</p>}
                    <div className="sj-memo-r3">
                      {badge.text ? (
                        <span className={`sj-memo-badge ${badge.cls}`}>{badge.text}</span>
                      ) : (
                        <span className="sj-memo-badge due">更新 {new Date(m.updatedAt).getMonth() + 1}月{new Date(m.updatedAt).getDate()}日</span>
                      )}
                      {catLabel(m.categoryKey) && <span className="sj-memo-cat-tag">{catLabel(m.categoryKey)}</span>}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="sj-memo-detail">
          {selected ? (
            <MemoEditor
              key={selected.id}
              memo={selected}
              categories={categories}
              onPersisted={onPersisted}
              onCategoryAdded={onCategoryAdded}
              onDelete={onDelete}
            />
          ) : (
            <EmptyState icon="pen-line" title="选择一条便签" description="左侧选择，或新建一条便签开始记录。" />
          )}
        </div>
      </div>
    </div>
  );
}
