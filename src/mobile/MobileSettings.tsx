import { useEffect, useState } from "react";
import { Button, Dialog, Icon, TextInput, Toggle, useToast } from "../components";
import type { ThemeMode } from "../features/types";
import { setSettings, useSettings } from "../settings/store";
import {
  appLockDisable,
  appLockSet,
  appLockStatus,
  clearData,
  collectDiagnostics,
  exportBundle,
  importBundle,
  openDataDir,
  pickExportPath,
  pickImportPath,
} from "../ipc/client";
import type { PageProps } from "../features/types";
import MobileCloud from "./MobileCloud";
import { TOOL_DEFS } from "./tools";
import "./mobile-settings.css";

const THEMES: { v: ThemeMode; label: string }[] = [
  { v: "light", label: "浅色" },
  { v: "dark", label: "深色" },
  { v: "system", label: "跟随" },
];
const FONTS: { v: "serif" | "system" | "wenkai"; label: string }[] = [
  { v: "serif", label: "衬线" },
  { v: "wenkai", label: "文楷" },
  { v: "system", label: "系统" },
];
const SIZES: { v: "small" | "standard" | "large" | "xl"; label: string }[] = [
  { v: "small", label: "小" },
  { v: "standard", label: "标准" },
  { v: "large", label: "大" },
  { v: "xl", label: "特大" },
];
const LINES: { v: "tight" | "normal" | "loose"; label: string }[] = [
  { v: "tight", label: "紧凑" },
  { v: "normal", label: "标准" },
  { v: "loose", label: "宽松" },
];

/** 移动端「我的」各入口的独立子页：按 route.section 渲染对应设置。 */
export default function MobileSettings(props: PageProps) {
  const section = props.route?.section ?? "appearance";
  if (section === "backup") return <BackupPage />;
  if (section === "lock") return <LockPage />;
  return <AppearancePage />;
}

function AppearancePage() {
  const s = useSettings();
  const toggleTool = (id: string, show: boolean) => {
    const cur = new Set(s.hiddenTools);
    if (show) cur.delete(id);
    else cur.add(id);
    setSettings({ hiddenTools: [...cur] });
  };
  return (
    <div className="sj-m-set">
      <h2 className="sj-m-subhead">外观与写作</h2>

      <div className="sj-m-section">
        <div className="sj-m-section__title">外观</div>
        <div className="sj-m-group">
          <div className="sj-m-row">
            <div className="sj-m-row__main">
              <span className="sj-m-row-label">主题</span>
            </div>
            <div className="sj-m-seg">
              {THEMES.map((t) => (
                <button
                  key={t.v}
                  type="button"
                  className={s.themeMode === t.v ? "is-active" : ""}
                  onClick={() => setSettings({ themeMode: t.v })}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="sj-m-row">
            <div className="sj-m-row__main">
              <span className="sj-m-row-label">正文字体</span>
            </div>
            <div className="sj-m-seg">
              {FONTS.map((f) => (
                <button
                  key={f.v}
                  type="button"
                  className={s.bodyFont === f.v ? "is-active" : ""}
                  onClick={() => setSettings({ bodyFont: f.v })}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          <div className="sj-m-row">
            <div className="sj-m-row__main">
              <span className="sj-m-row-label">字号</span>
            </div>
            <div className="sj-m-seg">
              {SIZES.map((z) => (
                <button
                  key={z.v}
                  type="button"
                  className={s.fontSize === z.v ? "is-active" : ""}
                  onClick={() => setSettings({ fontSize: z.v })}
                >
                  {z.label}
                </button>
              ))}
            </div>
          </div>
          <div className="sj-m-row">
            <div className="sj-m-row__main">
              <span className="sj-m-row-label">行距</span>
            </div>
            <div className="sj-m-seg">
              {LINES.map((l) => (
                <button
                  key={l.v}
                  type="button"
                  className={s.lineHeight === l.v ? "is-active" : ""}
                  onClick={() => setSettings({ lineHeight: l.v })}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>
          <div className="sj-m-row">
            <div className="sj-m-row__main">
              <span className="sj-m-row-label">纸张质感</span>
              <span className="sj-m-row-hint">极轻纸纹背景</span>
            </div>
            <div className="sj-m-row__ctrl">
              <Toggle
                checked={s.paperTexture}
                onChange={(v) => setSettings({ paperTexture: v })}
                label="纸张质感"
              />
            </div>
          </div>
          <div className="sj-m-row">
            <div className="sj-m-row__main">
              <span className="sj-m-row-label">日记题记</span>
              <span className="sj-m-row-hint">编辑器顶部引言</span>
            </div>
            <div className="sj-m-row__ctrl">
              <Toggle
                checked={s.epigraph}
                onChange={(v) => setSettings({ epigraph: v })}
                label="题记"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="sj-m-section">
        <div className="sj-m-section__title">顶部天气</div>
        <div className="sj-m-group">
          <div className="sj-m-row">
            <div className="sj-m-row__main">
              <span className="sj-m-row-label">显示天气</span>
              <span className="sj-m-row-hint">联网获取，默认关闭</span>
            </div>
            <div className="sj-m-row__ctrl">
              <Toggle
                checked={s.weatherEnabled}
                onChange={(v) => setSettings({ weatherEnabled: v })}
                label="显示天气"
              />
            </div>
          </div>
          {s.weatherEnabled && (
            <div className="sj-m-row">
              <div className="sj-m-row__main">
                <TextInput
                  value={s.weatherCity}
                  onChange={(e) => setSettings({ weatherCity: e.currentTarget.value })}
                  placeholder="城市名，如：杭州"
                  aria-label="天气城市"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="sj-m-section">
        <div className="sj-m-section__title">编辑工具栏</div>
        <div className="sj-m-group">
          {TOOL_DEFS.filter((t) => t.hideable).map((t) => (
            <div className="sj-m-row" key={t.id}>
              <div className="sj-m-row__main">
                <span className="sj-m-row-label">{t.label}</span>
              </div>
              <div className="sj-m-row__ctrl">
                <Toggle
                  checked={!s.hiddenTools.includes(t.id)}
                  onChange={(v) => toggleTool(t.id, v)}
                  label={t.label}
                />
              </div>
            </div>
          ))}
        </div>
        <p className="sj-m-row-hint" style={{ margin: "8px 4px 0" }}>
          关闭后该按钮不在编辑工具栏显示；撤销 / 重做始终保留。
        </p>
      </div>
    </div>
  );
}

function BackupPage() {
  const toast = useToast();
  const [clearOpen, setClearOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const doExport = async () => {
    setBusy(true);
    try {
      const path = await pickExportPath(
        `purenote-backup-${new Date().toISOString().slice(0, 10)}.zip`,
      );
      if (!path) return;
      const s = await exportBundle(path);
      toast(`已导出 ${s.entries} 篇 · ${s.media} 媒体`, "success");
    } catch {
      toast("导出失败", "error");
    } finally {
      setBusy(false);
    }
  };
  const doImport = async () => {
    setBusy(true);
    try {
      const path = await pickImportPath();
      if (!path) return;
      const r = await importBundle(path, "conflict");
      toast(`导入 ${r.entriesImported} 篇，跳过 ${r.entriesSkipped}`, "success");
    } catch {
      toast("导入失败", "error");
    } finally {
      setBusy(false);
    }
  };
  const doDiagnostics = async () => {
    setBusy(true);
    try {
      await collectDiagnostics();
      toast("诊断数据已就绪，可在桌面端导出", "default");
    } catch {
      toast("导出诊断失败", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sj-m-set">
      <h2 className="sj-m-subhead">备份与数据</h2>

      <div className="sj-m-section">
        <div className="sj-m-section__title">本地备份</div>
        <div className="sj-m-group">
          <button
            type="button"
            className="sj-m-list-item"
            disabled={busy}
            onClick={() => void doExport()}
          >
            <Icon name="download" size={22} />
            <span className="sj-m-mine-txt">导出备份包</span>
            <span className="sj-m-chevron">
              <Icon name="chevron-right" size={18} />
            </span>
          </button>
          <button
            type="button"
            className="sj-m-list-item"
            disabled={busy}
            onClick={() => void doImport()}
          >
            <Icon name="upload" size={22} />
            <span className="sj-m-mine-txt">从备份恢复</span>
            <span className="sj-m-chevron">
              <Icon name="chevron-right" size={18} />
            </span>
          </button>
        </div>
      </div>

      <div className="sj-m-section">
        <div className="sj-m-section__title">数据管理</div>
        <div className="sj-m-group">
          <button
            type="button"
            className="sj-m-list-item"
            onClick={() =>
              void openDataDir().catch(() => toast("请在应用内打开数据目录", "default"))
            }
          >
            <Icon name="open-folder" size={22} />
            <span className="sj-m-mine-txt">数据目录</span>
            <span className="sj-m-chevron">
              <Icon name="chevron-right" size={18} />
            </span>
          </button>
          <button
            type="button"
            className="sj-m-list-item"
            disabled={busy}
            onClick={() => void doDiagnostics()}
          >
            <Icon name="file-text" size={22} />
            <span className="sj-m-mine-txt">导出诊断包</span>
            <span className="sj-m-chevron">
              <Icon name="chevron-right" size={18} />
            </span>
          </button>
          <button
            type="button"
            className="sj-m-list-item sj-m-danger"
            onClick={() => setClearOpen(true)}
          >
            <Icon name="alert-bell" size={22} />
            <span className="sj-m-mine-txt">清空全部数据</span>
          </button>
        </div>
      </div>

      <div className="sj-m-section">
        <div className="sj-m-section__title">邮箱云备份</div>
        <MobileCloud />
      </div>

      <Dialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空全部数据？"
        description="将删除本机所有日记、分类与媒体，不可恢复。建议先导出备份。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setClearOpen(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                try {
                  const n = await clearData();
                  toast(`已清空 ${n} 条数据`, "success");
                } catch {
                  toast("清空失败", "error");
                }
                setClearOpen(false);
              }}
            >
              确认清空
            </Button>
          </>
        }
      />
    </div>
  );
}

function LockPage() {
  const toast = useToast();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () =>
    appLockStatus()
      .then((s) => setEnabled(s.enabled))
      .catch(() => setEnabled(false));
  useEffect(() => {
    void load();
  }, []);

  const enable = async () => {
    if (pin.length < 4) return toast("PIN 至少 4 位", "error");
    if (pin !== pin2) return toast("两次输入不一致", "error");
    setBusy(true);
    try {
      await appLockSet(pin);
      toast("应用锁已开启", "success");
      setPin("");
      setPin2("");
      setEnabled(true);
    } catch {
      toast("开启失败", "error");
    } finally {
      setBusy(false);
    }
  };
  const disable = async () => {
    setBusy(true);
    try {
      await appLockDisable(pin);
      toast("应用锁已关闭", "success");
      setPin("");
      setEnabled(false);
    } catch {
      toast("口令错误", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sj-m-set">
      <h2 className="sj-m-subhead">应用锁</h2>

      <div className="sj-m-section">
        <div className="sj-m-group">
          <div className="sj-m-row">
            <div className="sj-m-row__main">
              <span className="sj-m-row-label">启动时要求口令</span>
              <span className="sj-m-row-hint">
                {enabled === null ? "检测中…" : enabled ? "已开启" : "未开启"}
              </span>
            </div>
            <div className="sj-m-row__ctrl">
              <span className={"sj-m-lockbadge" + (enabled ? " on" : "")}>
                <Icon name="lock" size={18} />
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="sj-m-section">
        {enabled ? (
          <div className="sj-m-group">
            <div className="sj-m-row">
              <div className="sj-m-row__main">
                <TextInput
                  type="password"
                  inputMode="numeric"
                  value={pin}
                  onChange={(e) => setPin(e.currentTarget.value.replace(/\D/g, "").slice(0, 8))}
                  placeholder="输入当前 PIN 以关闭"
                  aria-label="当前口令"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="sj-m-group">
            <div className="sj-m-row">
              <div className="sj-m-row__main">
                <TextInput
                  type="password"
                  inputMode="numeric"
                  value={pin}
                  onChange={(e) => setPin(e.currentTarget.value.replace(/\D/g, "").slice(0, 8))}
                  placeholder="设置 4–8 位 PIN"
                  aria-label="新口令"
                />
              </div>
            </div>
            <div className="sj-m-row">
              <div className="sj-m-row__main">
                <TextInput
                  type="password"
                  inputMode="numeric"
                  value={pin2}
                  onChange={(e) => setPin2(e.currentTarget.value.replace(/\D/g, "").slice(0, 8))}
                  placeholder="再次输入 PIN"
                  aria-label="确认口令"
                />
              </div>
            </div>
          </div>
        )}
        <div className="sj-m-lock-act">
          {enabled ? (
            <Button
              variant="destructive"
              block
              disabled={busy || !pin}
              onClick={() => void disable()}
            >
              关闭应用锁
            </Button>
          ) : (
            <Button
              variant="primary"
              block
              disabled={busy || pin.length < 4 || pin !== pin2}
              onClick={() => void enable()}
            >
              开启应用锁
            </Button>
          )}
        </div>
        <p className="sj-m-set-foot">口令仅保存在本机，不会上传。</p>
      </div>
    </div>
  );
}
