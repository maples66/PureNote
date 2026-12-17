import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Icon from "../../components/Icon";
import { useDismiss } from "../../components/useDismiss";
import "./QuickTools.css";

export interface QuickToolDef {
  id: string;
  label: string;
  icon?: string;
  text?: string;
  run: () => void;
}

export interface QuickToolsProps {
  /** 可选的工具全集（顺序即面板中的显示顺序）。 */
  tools: QuickToolDef[];
  /** 已固定的工具 id（按显示顺序）。 */
  value: string[];
  onChange: (ids: string[]) => void;
  className?: string;
}

interface DragState {
  id: string;
  label: string;
  icon?: string;
  text?: string;
  x: number;
  y: number;
  over: boolean;
}

const LONG_PRESS_MS = 320;
const BTN_SIZE = 34;
const BTN_GAP = 4;

/**
 * 编辑器顶栏的空白区快捷工具栏（日记 / 备忘录共用）。
 * - 点击工具直接执行；右键空白区弹出菜单勾选要放置的工具。
 * - 点击“＋”打开工具面板：单击添加/移除；长按工具后拖入快捷栏松开亦可添加。
 */
export default function QuickTools({ tools, value, onChange, className }: QuickToolsProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const ctxRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [palettePos, setPalettePos] = useState<{ top: number; left: number }>({ top: -9999, left: -9999 });
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  // 可用宽度与容量：不换行，空间不足时隐藏“＋”并禁止继续添加。
  const [availW, setAvailW] = useState(0);

  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const suppressClick = useRef(false);
  const timerRef = useRef<number | null>(null);
  const draggingRef = useRef(false);

  const maxCount = availW > 0 ? Math.floor((availW + BTN_GAP) / (BTN_SIZE + BTN_GAP)) : 0;
  const maxCountRef = useRef(maxCount);
  maxCountRef.current = maxCount;

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setAvailW(el.clientWidth);
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useDismiss(paletteOpen, () => setPaletteOpen(false), paletteRef);
  useDismiss(ctx !== null, () => setCtx(null), ctxRef);

  const toggle = useCallback((id: string) => {
    const cur = valueRef.current;
    if (cur.includes(id)) {
      onChangeRef.current(cur.filter((x) => x !== id));
      return;
    }
    if (cur.length >= maxCountRef.current) return;
    onChangeRef.current([...cur, id]);
  }, []);

  const add = useCallback((id: string) => {
    const cur = valueRef.current;
    if (!cur.includes(id) && cur.length < maxCountRef.current) onChangeRef.current([...cur, id]);
  }, []);

  // 空间已满时收起添加面板，避免停留在无法继续添加的状态。
  useEffect(() => {
    if (!paletteOpen) return;
    const total = value.length;
    if (availW > 0 && total >= maxCount) setPaletteOpen(false);
  }, [paletteOpen, value.length, availW, maxCount]);

  // 卸载时清理长按计时器。
  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const openPalette = () => {
    if (pinned.length >= maxCount) return;
    const r = addBtnRef.current?.getBoundingClientRect();
    const width = 184;
    const left = r ? Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) : 8;
    const height = Math.min(tools.length * 35 + 44, window.innerHeight - 16);
    let top = r ? r.bottom + 6 : 8;
    // 下方空间不足时上翻到按钮上方，避免面板被视口底部裁切。
    if (r && top + height > window.innerHeight - 8) {
      top = Math.max(8, r.top - height - 6);
    }
    setPalettePos({ top, left });
    setPaletteOpen((o) => !o);
  };

  const openContext = (e: React.MouseEvent) => {
    e.preventDefault();
    setPaletteOpen(false);
    const width = 208;
    const height = Math.min(tools.length * 34 + 52, window.innerHeight - 16);
    setCtx({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - height - 8)),
    });
  };

  const onItemPointerDown = (e: React.PointerEvent, t: QuickToolDef) => {
    if (e.button !== 0 || value.includes(t.id) || value.length >= maxCountRef.current) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let moved = false;
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    const onMove = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 8) moved = true;
      if (!draggingRef.current) return;
      const r = wrapRef.current?.getBoundingClientRect();
      const over =
        !!r && ev.clientX >= r.left - 12 && ev.clientX <= r.right + 12 && ev.clientY >= r.top - 12 && ev.clientY <= r.bottom + 12;
      setDrag({ id: t.id, label: t.label, icon: t.icon, text: t.text, x: ev.clientX, y: ev.clientY, over });
    };
    const onUp = (ev: PointerEvent) => {
      clearTimer();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (!draggingRef.current) return;
      draggingRef.current = false;
      const r = wrapRef.current?.getBoundingClientRect();
      const inside =
        !!r && ev.clientX >= r.left - 12 && ev.clientX <= r.right + 12 && ev.clientY >= r.top - 12 && ev.clientY <= r.bottom + 12;
      setDrag(null);
      suppressClick.current = true;
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      if (inside) {
        add(t.id);
        setPaletteOpen(false);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    timerRef.current = window.setTimeout(() => {
      if (moved) return;
      draggingRef.current = true;
      const r = wrapRef.current?.getBoundingClientRect();
      const over =
        !!r && startX >= r.left - 12 && startX <= r.right - 12 && startY >= r.top - 12 && startY <= r.bottom + 12;
      setDrag({ id: t.id, label: t.label, icon: t.icon, text: t.text, x: startX, y: startY, over });
    }, LONG_PRESS_MS);
  };

  const pinned = value
    .map((id) => tools.find((t) => t.id === id))
    .filter((t): t is QuickToolDef => !!t);
  const isEmpty = pinned.length === 0;
  // 已固定工具 + “＋” 不超过可用容量时才渲染“＋”。
  const canAdd = pinned.length < maxCount;

  return (
    <div
      ref={wrapRef}
      className={`sj-quickbar${isEmpty ? " is-empty" : ""}${drag?.over ? " is-over" : ""}${className ? ` ${className}` : ""}`}
      onContextMenu={openContext}
      title={isEmpty ? "右键添加常用工具" : undefined}
    >
      {pinned.map((t) => (
        <button
          key={t.id}
          type="button"
          className="sj-quick__btn"
          aria-label={t.label}
          title={t.label}
          onClick={() => t.run()}
        >
          {t.icon ? <Icon name={t.icon} size={18} /> : <span className="sj-quick__text">{t.text}</span>}
        </button>
      ))}

      {canAdd && (
        <div className="sj-quick__palette-wrap" ref={paletteRef}>
          <button
            ref={addBtnRef}
            type="button"
            className="sj-quick__add"
            aria-label="添加快捷工具"
            aria-haspopup="true"
            aria-expanded={paletteOpen}
            title="添加快捷工具（长按工具可拖到空白处）"
            onClick={openPalette}
          >
            <Icon name="plus" size={17} />
          </button>
          {paletteOpen && (
            <div
              className="sj-quick__panel"
              role="menu"
              style={{ position: "fixed", top: palettePos.top, left: palettePos.left }}
            >
              <div className="sj-quick__hint">单击添加，长按拖入快捷栏</div>
              {tools.map((t) => {
                const on = value.includes(t.id);
                const full = !on && pinned.length >= maxCount;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={on}
                    disabled={full}
                    className={`sj-quick__item${on ? " is-pinned" : ""}`}
                    title={full ? "快捷栏空间不足" : undefined}
                    onPointerDown={(e) => {
                      if (!full) onItemPointerDown(e, t);
                    }}
                    onClick={() => {
                      if (suppressClick.current || full) return;
                      toggle(t.id);
                    }}
                  >
                    {t.icon ? <Icon name={t.icon} size={17} /> : <span className="sj-quick__text">{t.text}</span>}
                    <span>{t.label}</span>
                    {on && <Icon name="check" size={15} className="sj-quick__check" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {ctx && (
        <div
          ref={ctxRef}
          className="sj-quick__ctx"
          role="menu"
          aria-label="自定义快捷工具"
          style={{ left: ctx.x, top: ctx.y }}
        >
          <div className="sj-quick__hint">{canAdd ? "自定义快捷工具" : "快捷栏空间不足，移除后可再添加"}</div>
          {tools.map((t) => {
            const on = value.includes(t.id);
            const full = !on && pinned.length >= maxCount;
            return (
              <button
                key={t.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                disabled={full}
                className={`sj-quick__item${on ? " is-pinned" : ""}`}
                title={full ? "快捷栏空间不足" : undefined}
                onClick={() => {
                  if (full) return;
                  toggle(t.id);
                  setCtx(null);
                }}
              >
                {t.icon ? <Icon name={t.icon} size={17} /> : <span className="sj-quick__text">{t.text}</span>}
                <span>{t.label}</span>
                {on && <Icon name="check" size={15} className="sj-quick__check" />}
              </button>
            );
          })}
          {value.length > 0 && (
            <>
              <span className="sj-quick__divider" aria-hidden />
              <button
                type="button"
                role="menuitem"
                className="sj-quick__item sj-quick__item--danger"
                onClick={() => {
                  onChangeRef.current([]);
                  setCtx(null);
                }}
              >
                清空快捷栏
              </button>
            </>
          )}
        </div>
      )}

      {drag && (
        <div className="sj-quick__drag" style={{ left: drag.x, top: drag.y }} aria-hidden>
          {drag.icon ? <Icon name={drag.icon} size={16} /> : <span className="sj-quick__text">{drag.text}</span>}
          <span>{drag.label}</span>
        </div>
      )}
    </div>
  );
}
