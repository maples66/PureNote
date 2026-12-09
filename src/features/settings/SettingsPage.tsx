import { useCallback, useState, type ReactNode } from "react";
import { Button, Dialog, SelectInput, Toggle, useToast } from "../../components";
import {
  collectDiagnostics,
  diagnosticsFileName,
  downloadJson,
  isTauri,
  listTrash,
  normalizeError,
  restoreEntry,
} from "../../ipc/client";
import { setSettings, useSettings, type UserSettings } from "../../settings/store";
import type { EntryDTO } from "../../ipc/types";
import type { PageProps, ThemeMode } from "../types";
import CategoriesPanel from "./CategoriesPanel";
import "../pages.css";

const GROUPS = [
  "外观",
  "写作",
  "分类管理",
  "备份与恢复",
  "隐私与安全",
  "数据管理",
  "关于素笺",
] as const;

/** 设置中心骨架：类别导航 + 内容面板，三列对齐（design-spec §5.5）。 */
export default function SettingsPage({ themeMode, onThemeMode }: PageProps) {
  const toast = useToast();
  const s = useSettings();
  const [group, setGroup] = useState<(typeof GROUPS)[number]>("外观");
  const [clearOpen, setClearOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [trash, setTrash] = useState<EntryDTO[] | null>(null);

  const set = useCallback((patch: Partial<UserSettings>) => setSettings(patch), []);

  const pending = (what: string) => toast(`${what}将在后续里程碑接入`, "default");

  const exportDiagnostics = async () => {
    if (!isTauri()) {
      toast("诊断包导出需在 Tauri 宿主内运行（npm run tauri dev）", "error");
      return;
    }
    setExporting(true);
    try {
      const bundle = await collectDiagnostics();
      const name = diagnosticsFileName(bundle);
      downloadJson(name, bundle);
      toast(`诊断包已导出：${name}（默认下载目录，不含正文/密钥）`, "success");
    } catch (e) {
      toast(`导出失败：${normalizeError(e).message}`, "error");
    } finally {
      setExporting(false);
    }
  };

  const loadTrash = () => {
    listTrash()
      .then(setTrash)
      .catch(() => setTrash([]));
  };

  const doRestore = async (id: string) => {
    try {
      await restoreEntry(id);
      loadTrash();
      toast("已恢复到时间轴");
    } catch {
      toast("恢复失败", "error");
    }
  };

  return (
    <section className="sj-page sj-page--wide">
      <h1 className="sj-page-title">设置</h1>
      <p className="sj-page-sub">让素笺保持你喜欢的样子。</p>

      <div className="sj-set-layout">
        <nav className="sj-set-nav" aria-label="设置分组">
          {GROUPS.map((g) => (
            <button
              key={g}
              type="button"
              className={g === group ? "active" : ""}
              aria-current={g === group ? "true" : undefined}
              onClick={() => setGroup(g)}
            >
              {g}
            </button>
          ))}
        </nav>

        <div>
          {group === "外观" && (
            <div className="sj-set-group">
              <h3>界面外观</h3>
              <Row label="主题" hint="跟随系统时随设备深浅色自动切换。">
                <SelectInput
                  aria-label="主题"
                  value={themeMode}
                  onChange={(e) => onThemeMode(e.currentTarget.value as ThemeMode)}
                >
                  <option value="system">跟随系统</option>
                  <option value="light">浅色</option>
                  <option value="dark">深色</option>
                </SelectInput>
              </Row>
              <Row label="纸张质感" hint="为整体背景叠加极轻微纸纹（不影响阅读）。">
                <Toggle
                  checked={s.paperTexture}
                  onChange={(v) => set({ paperTexture: v })}
                  label="纸张质感"
                />
              </Row>
              <Row label="正文文字" hint="只影响日记正文。">
                <SelectInput
                  aria-label="正文字体"
                  value={s.bodyFont}
                  onChange={(e) =>
                    set({ bodyFont: e.currentTarget.value as UserSettings["bodyFont"] })
                  }
                >
                  <option value="system">系统默认</option>
                  <option value="wenkai">霞鹜文楷</option>
                </SelectInput>
              </Row>
              <Row label="正文大小" hint="即时生效并保存。">
                <SelectInput
                  aria-label="正文大小"
                  value={s.fontSize}
                  onChange={(e) =>
                    set({ fontSize: e.currentTarget.value as UserSettings["fontSize"] })
                  }
                >
                  <option value="standard">标准 · 17px</option>
                  <option value="small">稍小 · 15px</option>
                  <option value="large">稍大 · 19px</option>
                  <option value="xl">最大 · 21px</option>
                </SelectInput>
              </Row>
            </div>
          )}

          {group === "写作" && (
            <div className="sj-set-group">
              <h3>写作空间</h3>
              <Row label="显示每日题记" hint="题记可随时关闭，正文空间优先。">
                <Toggle
                  checked={s.epigraph}
                  onChange={(v) => set({ epigraph: v })}
                  label="显示每日题记"
                />
              </Row>
              <Row label="行距" hint="改善长时间阅读体验。">
                <SelectInput
                  aria-label="行距"
                  value={s.lineHeight}
                  onChange={(e) =>
                    set({ lineHeight: e.currentTarget.value as UserSettings["lineHeight"] })
                  }
                >
                  <option value="tight">紧凑 · 1.7</option>
                  <option value="normal">标准 · 1.85</option>
                  <option value="loose">舒展 · 2.0</option>
                </SelectInput>
              </Row>
            </div>
          )}

          {group === "分类管理" && <CategoriesPanel />}
          {group === "备份与恢复" && (
            <div className="sj-set-group">
              <h3>加密备份与恢复</h3>
              <Row label="云备份" hint="默认关闭。开启后先加密，再传输到你的邮箱。">
                <Button onClick={() => pending("备份配置")}>尚未开启</Button>
              </Row>
            </div>
          )}
          {group === "隐私与安全" && (
            <div className="sj-set-group">
              <h3>隐私与安全</h3>
              <Row label="应用锁" hint="本地 PIN / 生物识别（M5）。">
                <Button onClick={() => pending("应用锁")}>尚未开启</Button>
              </Row>
            </div>
          )}
          {group === "数据管理" && (
            <div className="sj-set-group">
              <h3>数据管理</h3>
              <Row label="导出诊断包" hint="仅运行环境元信息，保存到系统下载目录。">
                <Button loading={exporting} onClick={exportDiagnostics}>
                  导出诊断
                </Button>
              </Row>
              <Row label="回收站" hint="删除的日记保留 30 天。">
                <Button onClick={loadTrash}>查看</Button>
              </Row>
              {trash && (
                <div className="sj-trash">
                  {trash.length === 0 ? (
                    <p className="sj-note">回收站为空。</p>
                  ) : (
                    trash.map((t) => (
                      <div key={t.id} className="sj-trash-row">
                        <span>
                          {t.entryDate} · {t.categoryKey}
                        </span>
                        <button
                          type="button"
                          className="sj-cat-del"
                          onClick={() => doRestore(t.id)}
                        >
                          恢复
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
              <Row label="清空所有数据" hint="不可恢复；删除先进入 30 天回收站。">
                <Button variant="destructive" onClick={() => setClearOpen(true)}>
                  清空
                </Button>
              </Row>
            </div>
          )}
          {group === "关于素笺" && (
            <SetNote title="关于素笺">
              一日一笺，落笔成书。版本 0.1.0（工程底座 / 设计系统 / 写作内核 / 组织与检索）。
            </SetNote>
          )}
        </div>
      </div>

      <Dialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空所有数据？"
        description="该操作将删除本机全部日记与媒体，进入回收站 30 天后不可恢复。当前阶段不会真正执行。"
        footer={
          <>
            <Button onClick={() => setClearOpen(false)}>取消</Button>
            <Button
              variant="destructive"
              onClick={() => {
                setClearOpen(false);
                pending("清空数据");
              }}
            >
              仍然清空
            </Button>
          </>
        }
      />
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="sj-set-row">
      <span className="sj-set-row__label">{label}</span>
      <div>{children}</div>
      <small>{hint}</small>
    </div>
  );
}

function SetNote({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="sj-set-group">
      <h3>{title}</h3>
      <p className="sj-page-sub" style={{ marginBottom: 0 }}>
        {children}
      </p>
    </div>
  );
}
