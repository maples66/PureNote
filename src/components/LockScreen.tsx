import { useState } from "react";
import { appLockVerify } from "../ipc/client";
import { Button, Icon, useToast } from "../components";

/**
 * 应用锁解锁屏（M5 §5.9）。开启应用锁后，启动即以此覆盖层挡住内容；输入正确 PIN 才放行。
 * 口令经后端 Argon2id 校验，前端不缓存 PIN；仅数字输入，键盘可操作、屏幕阅读器友好。
 * 注：这是设备内访问摩擦，非磁盘加密（机密性由 OS/M4 加密备份承担）。
 */
export default function LockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const toast = useToast();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!pin) return;
    setBusy(true);
    setError(null);
    try {
      const ok = await appLockVerify(pin);
      if (ok) {
        setPin("");
        onUnlocked();
      } else {
        setError("口令不正确，请重试");
        setPin("");
        toast("口令不正确", "error");
      }
    } catch {
      setError("校验失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sj-lock" role="dialog" aria-modal="true" aria-labelledby="sj-lock-title">
      <div className="sj-lock__panel">
        <span className="sj-lock__icon" aria-hidden="true">
          <Icon name="lock" size={28} />
        </span>
        <h1 id="sj-lock-title" className="sj-lock__title">
          素笺已锁定
        </h1>
        <p className="sj-lock__sub">输入解锁口令以继续。</p>
        <form
          className="sj-lock__form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input
            className="sj-input sj-lock__input"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            aria-label="解锁口令"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "sj-lock-err" : undefined}
            value={pin}
            onChange={(e) => setPin(e.currentTarget.value.replace(/\D/g, "").slice(0, 8))}
          />
          {error && (
            <p id="sj-lock-err" className="sj-lock__err" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" loading={busy} disabled={!pin}>
            解锁
          </Button>
        </form>
      </div>
    </div>
  );
}
