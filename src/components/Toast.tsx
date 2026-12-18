import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Icon from "./Icon";

type Tone = "default" | "error" | "success";
interface ToastItem {
  id: number;
  text: string;
  tone: Tone;
}

interface ToastApi {
  push: (text: string, tone?: Tone) => void;
}

const Ctx = createContext<ToastApi>({ push: () => {} });

/** 轻量全局提示。保存 / 备份反馈用，不持续占位（design-spec §5.1）。 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const idRef = useRef(0);

  const push = useCallback((text: string, tone: Tone = "default") => {
    const id = ++idRef.current;
    setItems((list) => [...list, { id, text, tone }]);
    setTimeout(() => setItems((list) => list.filter((i) => i.id !== id)), 3200);
  }, []);

  const value = useMemo(() => ({ push }), [push]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="sj-toast-host" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`sj-toast sj-toast--${t.tone}`}>
            <Icon
              name={
                t.tone === "success"
                  ? "check-circle"
                  : t.tone === "error"
                    ? "triangle-alert"
                    : "info"
              }
              size={18}
            />
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

/** 返回 push(text, tone?) 函数。 */
export function useToast(): ToastApi["push"] {
  return useContext(Ctx).push;
}
