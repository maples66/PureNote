import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon, useToast } from "../components";
import {
  createMemo,
  deleteMemo,
  listMemoCategories,
  listMemos,
  normalizeError,
  setMemoDone,
} from "../ipc/client";
import type { MemoCategoryDTO, MemoDTO } from "../ipc/types";
import MobileMemoEditor from "./MobileMemoEditor";
import { dueBadge, effectiveDone, isRepeating } from "../features/memo/memoTime";
import "../features/memo/memo.css";
import "./mobile-memo.css";

type DoneFilter = "done" | "undone" | null;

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

export default function MobileMemo() {
  const toast = useToast();
  const [categories, setCategories] = useState<MemoCategoryDTO[]>([]);
  const [memos, setMemos] = useState<MemoDTO[]>([]);
  const [tab, setTab] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [doneFilter, setDoneFilter] = useState<DoneFilter>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const categoryKey = tab.startsWith("cat:") ? tab.slice(4) : null;
  const view = tab === "fav" ? "fav" : "all";

  const refresh = useCallback(async () => {
    try {
      const list = await listMemos(view, categoryKey, query || null);
      setMemos(list);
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

  const onCategoryAdded = useCallback((cat: MemoCategoryDTO) => {
    setCategories((prev) => (prev.some((c) => c.key === cat.key) ? prev : [...prev, cat]));
  }, []);

  const onPersisted = useCallback((m: MemoDTO) => {
    setMemos((prev) => {
      const exists = prev.some((x) => x.id === m.id);
      return exists ? prev.map((x) => (x.id === m.id ? m : x)) : [m, ...prev];
    });
  }, []);

  const onNew = useCallback(async () => {
    try {
      const created = await createMemo(categoryKey);
      setMemos((prev) => [created, ...prev]);
      setSelectedId(created.id);
    } catch (e) {
      toast(normalizeError(e).message || "新建失败", "error");
    }
  }, [categoryKey, toast]);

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

  const catLabel = useCallback(
    (key: string | null) => (key ? categories.find((c) => c.key === key)?.label ?? null : null),
    [categories],
  );

  const visible = useMemo(() => {
    const now = Date.now();
    const withDone = memos.map((m) => ({ m, done: effectiveDone(m, now) }));
    return withDone
      .filter(({ done }) =>
        doneFilter === null ? true : doneFilter === "done" ? done : !done,
      )
      .sort((a, b) => {
        if (a.done !== b.done) return Number(a.done) - Number(b.done);
        if (a.m.pin !== b.m.pin) return Number(b.m.pin) - Number(a.m.pin);
        return b.m.updatedAt - a.m.updatedAt;
      })
      .map((x) => x.m);
  }, [memos, doneFilter]);

  const selected = useMemo(() => memos.find((m) => m.id === selectedId) ?? null, [memos, selectedId]);

  if (selected) {
    return (
      <MobileMemoEditor
        memo={selected}
        categories={categories}
        onBack={() => setSelectedId(null)}
        onPersisted={onPersisted}
        onCategoryAdded={onCategoryAdded}
        onDelete={async (m) => {
          try {
            await deleteMemo(m.id);
            setSelectedId(null);
            setMemos((prev) => prev.filter((x) => x.id !== m.id));
            toast("已移入回收站", "success");
          } catch (e) {
            toast(normalizeError(e).message || "删除失败", "error");
          }
        }}
      />
    );
  }

  return (
    <div className="sj-mm">
      <div className="sj-mm-head">
        <h1 className="sj-mm-title">备忘录</h1>
        <button type="button" className="sj-mm-new" onClick={onNew}>
          <Icon name="plus" size={18} /> 新建
        </button>
      </div>

      <label className="sj-mm-search">
        <Icon name="search" size={16} />
        <input placeholder="搜索便签" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>

      <div className="sj-mm-tabs">
        <button className={tab === "all" ? "on" : ""} onClick={() => setTab("all")}>
          全部
        </button>
        <button className={tab === "fav" ? "on" : ""} onClick={() => setTab("fav")}>
          收藏
        </button>
        {categories.length > 0 && <span className="sj-mm-tabs-div" />}
        {categories.map((c) => (
          <button key={c.key} className={tab === `cat:${c.key}` ? "on" : ""} onClick={() => setTab(`cat:${c.key}`)}>
            <span className="sj-memo-dot" style={{ background: c.color }} />
            {c.label}
          </button>
        ))}
      </div>

      <div className="sj-mm-filter">
        <button
          className={doneFilter === "undone" ? "sj-memo-chip on" : "sj-memo-chip"}
          onClick={() => setDoneFilter(doneFilter === "undone" ? null : "undone")}
        >
          未完成 <span className="sj-memo-chip-cnt">{memos.filter((m) => !effectiveDone(m)).length}</span>
        </button>
        <button
          className={doneFilter === "done" ? "sj-memo-chip on" : "sj-memo-chip"}
          onClick={() => setDoneFilter(doneFilter === "done" ? null : "done")}
        >
          已完成 <span className="sj-memo-chip-cnt">{memos.filter((m) => effectiveDone(m)).length}</span>
        </button>
        <span className="sj-mm-count">{visible.length} 条</span>
      </div>

      {loading ? (
        <p className="sj-mm-loading">加载中…</p>
      ) : visible.length === 0 ? (
        <div className="sj-mm-empty">
          <Icon name="archive-scrolls" size={44} />
          <p>{query ? "没有匹配的便签" : doneFilter ? "没有符合条件的便签" : "还没有便签"}</p>
        </div>
      ) : (
        <div className="sj-mm-cards">
          {visible.map((m) => {
            const badge = dueBadge(m);
            const done = effectiveDone(m);
            const t = countTasks(m.bodyJson);
            return (
              <div
                key={m.id}
                className={done ? "sj-mm-card done" : "sj-mm-card"}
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
                <div className="sj-mm-card-main">
                  <div className="sj-mm-card-title">
                    {m.pin && <span className="sj-memo-pin">置顶</span>}
                    <span className="sj-mm-card-name">{m.title || "无标题"}</span>
                    <span className="sj-mm-card-flags">
                      {m.fav && <Icon name="bookmark" size={14} className="sj-memo-fav" label="收藏" />}
                      {t.total > 0 && (
                        <span className="sj-memo-prog">
                          {t.done}/{t.total}
                        </span>
                      )}
                      {isRepeating(m.freq) && <Icon name="restore" size={14} label="周期" />}
                    </span>
                  </div>
                  {m.plainText.trim() && (
                    <p className="sj-mm-card-prev">{m.plainText.replace(/\s+/g, " ").slice(0, 70)}</p>
                  )}
                  <div className="sj-mm-card-foot">
                    {badge.text ? (
                      <span className={`sj-memo-badge ${badge.cls}`}>{badge.text}</span>
                    ) : (
                      <span className="sj-memo-badge due">
                        更新 {new Date(m.updatedAt).getMonth() + 1}月{new Date(m.updatedAt).getDate()}日
                      </span>
                    )}
                    {catLabel(m.categoryKey) && <span className="sj-memo-cat-tag">{catLabel(m.categoryKey)}</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
