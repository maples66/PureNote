import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import Icon from "../../components/Icon";
import { useDismiss } from "../../components/useDismiss";
import "./CategoryColorPicker.css";

/** 预设分类颜色（与 tokens.css 的 --sj-cat-* 保持一致）。 */
export const CATEGORY_PRESET_COLORS = [
  "var(--sj-cat-work)",
  "var(--sj-cat-life)",
  "var(--sj-cat-study)",
  "var(--sj-cat-mood)",
  "var(--sj-cat-travel)",
  "var(--sj-cat-custom)",
];

/** 默认灰色（新增分类未选色时使用）。 */
export const CATEGORY_DEFAULT_COLOR = "var(--sj-cat-custom)";

const TOKEN_HEX: Record<string, string> = {
  "--sj-cat-work": "#647fa4",
  "--sj-cat-life": "#c98a6b",
  "--sj-cat-study": "#b18a4a",
  "--sj-cat-mood": "#a27e9b",
  "--sj-cat-travel": "#789477",
  "--sj-cat-custom": "#8b857a",
};

/** 把 token / hex 颜色统一成 #rrggbb，供原生取色盘回填。 */
function colorToHex(color: string): string {
  const s = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s;
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return "#" + s.slice(1).split("").map((c) => c + c).join("");
  }
  const fallback = TOKEN_HEX["--sj-cat-custom"] ?? "#8b857a";
  const m = /^var\(\s*(--[\w-]+)\s*\)$/.exec(s);
  if (m) {
    const token = m[1] ?? "";
    const fixed = TOKEN_HEX[token];
    if (fixed) return fixed;
    if (typeof document !== "undefined") {
      const v = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
      if (/^#[0-9a-f]{6}$/i.test(v)) return v;
    }
  }
  return fallback;
}

export interface CategoryColorPickerProps {
  value: string;
  onChange: (color: string) => void;
}

/**
 * 分类颜色选择器：默认只显示当前颜色的圆形图标；点击后展开预设颜色（末尾为加号），
 * 点击加号弹出系统取色盘任选颜色；选色后圆点立即变为所选颜色。
 */
export default function CategoryColorPicker({ value, onChange }: CategoryColorPickerProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const nativeRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({
    position: "fixed",
    top: -9999,
    left: -9999,
  });

  useDismiss(open, () => setOpen(false), wrapRef);

  const place = () => {
    const t = triggerRef.current?.getBoundingClientRect();
    if (!t) return;
    const p = panelRef.current?.getBoundingClientRect();
    const pw = p?.width ?? 224;
    const ph = p?.height ?? 44;
    const gap = 6;
    const margin = 8;
    let top = t.bottom + gap;
    if (top + ph > window.innerHeight - margin && t.top - gap - ph > margin) {
      top = t.top - gap - ph;
    }
    const left = Math.max(margin, Math.min(t.left, window.innerWidth - pw - margin));
    setStyle({ position: "fixed", top, left });
  };

  useLayoutEffect(() => {
    if (open) place();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => place();
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const currentHex = colorToHex(value);
  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <div className="sj-cpick" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="sj-cpick__trigger"
        aria-label="选择颜色"
        title="选择颜色"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="sj-cpick__dot" style={{ background: value }} />
      </button>
      {open && (
        <div
          ref={panelRef}
          className="sj-cpick__panel"
          role="group"
          aria-label="预设颜色"
          style={style}
        >
          {CATEGORY_PRESET_COLORS.map((col, i) => (
            <button
              key={col}
              type="button"
              className={
                colorToHex(col) === currentHex ? "sj-cpick__swatch is-on" : "sj-cpick__swatch"
              }
              style={{ background: col }}
              aria-label={`预设颜色 ${i + 1}`}
              title="预设颜色"
              onClick={() => pick(col)}
            />
          ))}
          <button
            type="button"
            className="sj-cpick__plus"
            aria-label="自定义颜色"
            title="自定义颜色"
            onClick={() => nativeRef.current?.click()}
          >
            <Icon name="plus" size={13} />
          </button>
          <input
            ref={nativeRef}
            type="color"
            className="sj-cpick__native"
            tabIndex={-1}
            aria-hidden="true"
            value={currentHex}
            onChange={(e) => pick(e.currentTarget.value)}
          />
        </div>
      )}
    </div>
  );
}
