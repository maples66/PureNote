import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button, Dialog, SelectInput, TextInput, Toggle, useToast } from "../../components";
import {
  appLockDisable,
  appLockSet,
  appLockStatus,
  backupTestConnection,
  clearBackupAuth,
  clearData,
  cloudBackup,
  cloudDelete,
  cloudFetch,
  cloudList,
  collectDiagnostics,
  createBackup,
  createSnapshot,
  dataDirs,
  diagnosticsFileName,
  downloadJson,
  exportBundle,
  getBackupConfig,
  importBundle,
  isTauri,
  lastBackup,
  listConflicts,
  listSnapshots,
  normalizeError,
  openDataDir,
  revealPath,
  pickExportPath,
  pickImportPath,
  pickRestorePath,
  previewImportBundle,
  previewRestore,
  restoreBackup,
  saveBackupConfig,
  saveDiagnostics,
  setBackupAuth,
  softDelete,
} from "../../ipc/client";
import { labelOf, useCategories } from "../useCategories";
import { setSettings, useSettings, type UserSettings } from "../../settings/store";
import type {
  AppLockStatusDTO,
  BackupConfigDTO,
  DataDirsDTO,
  EntryDTO,
  ImportPreviewDTO,
  ImportStrategy,
  LastBackupDTO,
  RemoteSnapshotDTO,
  RestorePreviewDTO,
} from "../../ipc/types";
import type { PageProps, ThemeMode } from "../types";
import CategoriesPanel from "./CategoriesPanel";
import "../pages.css";

/** YYYY-MM-DD → YYYY年M月D日。 */
function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${y}年${m}月${d}日`;
}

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
  const categories = useCategories();
  const [group, setGroup] = useState<(typeof GROUPS)[number]>("外观");
  // 备份方式：默认普通（不加密 .sujian）；开启后为加密备份（.sujianx）。
  const [encrypt, setEncrypt] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [bundleBusy, setBundleBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importCtx, setImportCtx] = useState<{ path: string; preview: ImportPreviewDTO } | null>(
    null,
  );
  const [strategy, setStrategy] = useState<ImportStrategy>("conflict");
  const [importing, setImporting] = useState(false);
  const [backupPw, setBackupPw] = useState("");
  const [creating, setCreating] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreCtx, setRestoreCtx] = useState<{ path: string; preview: RestorePreviewDTO } | null>(
    null,
  );
  const [restoreStrategy, setRestoreStrategy] = useState<ImportStrategy>("conflict");
  const [restoring, setRestoring] = useState(false);
  const [lockOn, setLockOn] = useState<boolean | null>(null);
  const [lockPin, setLockPin] = useState("");
  const [lockConfirm, setLockConfirm] = useState("");
  const [lockOffPin, setLockOffPin] = useState("");
  const [lockBusy, setLockBusy] = useState(false);
  const [dirs, setDirs] = useState<DataDirsDTO | null>(null);
  const [snaps, setSnaps] = useState<string[] | null>(null);
  const [snapBusy, setSnapBusy] = useState(false);
  const [lastBk, setLastBk] = useState<LastBackupDTO | null | undefined>(undefined);
  const [conflicts, setConflicts] = useState<EntryDTO[] | null>(null);
  // 邮箱云备份（§5.8）
  const [cloudCfg, setCloudCfg] = useState<BackupConfigDTO | null>(null);
  const [cloudHasAuth, setCloudHasAuth] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [authInput, setAuthInput] = useState("");
  const [remoteSnaps, setRemoteSnaps] = useState<RemoteSnapshotDTO[] | undefined>(undefined);
  const [cloudRestoreBusy, setCloudRestoreBusy] = useState(false);
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 8);

  const set = useCallback((patch: Partial<UserSettings>) => setSettings(patch), []);

  const exportDiagnostics = async () => {
    setExporting(true);
    try {
      if (isTauri()) {
        const path = await saveDiagnostics();
        if (path) toast(`诊断包已保存：${path}（不含正文/密钥）`, "success");
      } else {
        const bundle = await collectDiagnostics();
        const name = diagnosticsFileName(bundle);
        downloadJson(name, bundle);
        toast(`诊断包已导出：${name}`, "success");
      }
    } catch (e) {
      toast(`导出失败：${normalizeError(e).message}`, "error");
    } finally {
      setExporting(false);
    }
  };

  const doClearData = async () => {
    if (!isTauri()) {
      toast("清空需在 Tauri 宿主内运行（npm run tauri dev）", "error");
      return;
    }
    setClearing(true);
    try {
      const n = await clearData();
      setClearOpen(false);
      toast(n > 0 ? `已将 ${n} 篇移入回收站（30 天内可恢复）` : "没有可清空的日记", "success");
    } catch (e) {
      toast(`清空失败：${normalizeError(e).message}`, "error");
    } finally {
      setClearing(false);
    }
  };

  const doExportBundle = async () => {
    if (!isTauri()) {
      toast("导出需在 Tauri 宿主内运行（npm run tauri dev）", "error");
      return;
    }
    setBundleBusy(true);
    try {
      const name = `purenote-${Date.now()}.sujian`;
      const path = await pickExportPath(name);
      if (!path) return; // 取消
      const s = await exportBundle(path);
      toast(`已导出 ${s.entries} 篇 / ${s.categories} 分类 / ${s.media} 媒体`, "success");
    } catch (e) {
      toast(`导出失败：${normalizeError(e).message}`, "error");
    } finally {
      setBundleBusy(false);
    }
  };

  const startImport = async () => {
    if (!isTauri()) {
      toast("导入需在 Tauri 宿主内运行（npm run tauri dev）", "error");
      return;
    }
    setBundleBusy(true);
    try {
      const path = await pickImportPath();
      if (!path) return; // 取消
      const preview = await previewImportBundle(path); // 校验不通过会抛错，不落库
      setImportCtx({ path, preview });
      setStrategy("conflict");
      setImportOpen(true);
    } catch (e) {
      toast(`无法读取该包：${normalizeError(e).message}`, "error");
    } finally {
      setBundleBusy(false);
    }
  };

  const doImport = async () => {
    if (!importCtx) return;
    setImporting(true);
    try {
      const r = await importBundle(importCtx.path, strategy);
      const parts = [`新增 ${r.entriesImported} 篇`];
      if (r.conflictCopies) parts.push(`${r.conflictCopies} 篇保留为冲突副本`);
      if (r.entriesSkipped) parts.push(`${r.entriesSkipped} 篇跳过`);
      if (r.categoriesCreated) parts.push(`新建 ${r.categoriesCreated} 个分类`);
      if (r.mediaImported) parts.push(`导入 ${r.mediaImported} 个媒体`);
      if (r.mediaReused) parts.push(`复用 ${r.mediaReused} 个媒体`);
      toast(`导入完成：${parts.join("，")}`, "success");
      setImportOpen(false);
      setImportCtx(null);
    } catch (e) {
      toast(`导入失败，已回滚，你的数据未改动：${normalizeError(e).message}`, "error");
    } finally {
      setImporting(false);
    }
  };

  const doCreateBackup = async () => {
    if (!isTauri()) {
      toast("加密备份需在 Tauri 宿主内运行（npm run tauri dev）", "error");
      return;
    }
    if (!backupPw) {
      toast("请先设置备份口令", "error");
      return;
    }
    setCreating(true);
    try {
      const s = await createBackup(backupPw);
      if (s)
        toast(
          `已生成加密备份：${s.entries} 篇 / ${s.media} 媒体（口令不存储，丢失不可恢复）`,
          "success",
        );
    } catch (e) {
      toast(`备份失败：${normalizeError(e).message}`, "error");
    } finally {
      setCreating(false);
    }
  };

  const startRestore = async () => {
    if (!isTauri()) {
      toast("恢复需在 Tauri 宿主内运行（npm run tauri dev）", "error");
      return;
    }
    if (!backupPw) {
      toast("请先输入用于该备份的口令", "error");
      return;
    }
    try {
      const path = await pickRestorePath();
      if (!path) return; // 取消
      const preview = await previewRestore(path, backupPw); // 口令错误 / 篡改在此失败
      setRestoreCtx({ path, preview });
      setRestoreStrategy("conflict");
      setRestoreOpen(true);
    } catch (e) {
      toast(`无法解密该包：${normalizeError(e).message}`, "error");
    }
  };

  const doRestoreMerge = async () => {
    if (!restoreCtx) return;
    setRestoring(true);
    try {
      const r = await restoreBackup(restoreCtx.path, backupPw, restoreStrategy);
      const parts = [`新增 ${r.entriesImported} 篇`];
      if (r.conflictCopies) parts.push(`${r.conflictCopies} 篇保留为冲突副本`);
      if (r.entriesSkipped) parts.push(`${r.entriesSkipped} 篇跳过`);
      toast(`恢复完成：${parts.join("，")}`, "success");
      setRestoreOpen(false);
      setRestoreCtx(null);
    } catch (e) {
      toast(`恢复失败，已回滚，你的数据未改动：${normalizeError(e).message}`, "error");
    } finally {
      setRestoring(false);
    }
  };

  const refreshLock = () => {
    if (!isTauri()) {
      setLockOn(false);
      return;
    }
    appLockStatus()
      .then((s: AppLockStatusDTO) => setLockOn(s.enabled))
      .catch(() => setLockOn(false));
  };

  const enableLock = async () => {
    if (lockPin.length < 4 || lockPin.length > 8) {
      toast("PIN 须为 4–8 位数字", "error");
      return;
    }
    if (lockPin !== lockConfirm) {
      toast("两次输入不一致", "error");
      return;
    }
    setLockBusy(true);
    try {
      await appLockSet(lockPin);
      toast("应用锁已开启（口令仅存哈希，丢失需重装清空，无法找回）", "success");
      setLockPin("");
      setLockConfirm("");
      refreshLock();
    } catch (e) {
      toast(`开启失败：${normalizeError(e).message}`, "error");
    } finally {
      setLockBusy(false);
    }
  };

  const disableLock = async () => {
    if (!lockOffPin) {
      toast("请输入当前 PIN 以关闭", "error");
      return;
    }
    setLockBusy(true);
    try {
      await appLockDisable(lockOffPin);
      toast("应用锁已关闭");
      setLockOffPin("");
      refreshLock();
    } catch (e) {
      toast(`关闭失败：${normalizeError(e).message}`, "error");
    } finally {
      setLockBusy(false);
    }
  };

  const refreshDirs = () => {
    dataDirs()
      .then(setDirs)
      .catch(() => setDirs(null));
    listSnapshots()
      .then(setSnaps)
      .catch(() => setSnaps([]));
  };

  const doCreateSnapshot = async () => {
    setSnapBusy(true);
    try {
      const p = await createSnapshot("manual");
      toast(`已创建本地快照：${p.split(/[\\/]/).pop()}`, "success");
      refreshDirs();
    } catch (e) {
      toast(`快照失败：${normalizeError(e).message}`, "error");
    } finally {
      setSnapBusy(false);
    }
  };

  const doOpenDir = async () => {
    try {
      await openDataDir();
    } catch (e) {
      toast(`打开目录失败：${normalizeError(e).message}`, "error");
    }
  };

  // F19：一键打开上次备份所在目录。
  const doRevealBackup = async () => {
    if (!lastBk) return;
    try {
      await revealPath(lastBk.path);
    } catch (e) {
      toast(`打开位置失败：${normalizeError(e).message}`, "error");
    }
  };

  const refreshBackupInfo = () => {
    lastBackup()
      .then(setLastBk)
      .catch(() => setLastBk(null));
  };

  // ---------- 邮箱云备份（§5.8） ----------
  const refreshCloud = () => {
    if (!isTauri()) {
      setCloudCfg(null);
      return;
    }
    getBackupConfig()
      .then((v) => {
        setCloudCfg(v.config);
        setCloudHasAuth(v.hasAuthCode);
      })
      .catch(() => setCloudCfg(null));
  };

  const patchCloud = (patch: Partial<BackupConfigDTO>) =>
    setCloudCfg((c) => (c ? { ...c, ...patch } : c));

  const saveCloud = async () => {
    if (!cloudCfg) return;
    setCloudBusy(true);
    try {
      await saveBackupConfig(cloudCfg);
      toast("邮箱备份设置已保存", "success");
      refreshCloud();
    } catch (e) {
      toast(`保存失败：${normalizeError(e).message}`, "error");
    } finally {
      setCloudBusy(false);
    }
  };

  const saveAuth = async () => {
    if (!authInput.trim()) {
      toast("请输入 QQ 邮箱的 IMAP/SMTP 授权码", "error");
      return;
    }
    setCloudBusy(true);
    try {
      await saveBackupConfig(cloudCfg!); // 先确保邮箱已保存
      await setBackupAuth(authInput.trim());
      setAuthInput("");
      toast("授权码已存入系统凭据管理器（不入配置/日志）", "success");
      refreshCloud();
    } catch (e) {
      toast(`保存授权码失败：${normalizeError(e).message}`, "error");
    } finally {
      setCloudBusy(false);
    }
  };

  const clearAuth = async () => {
    setCloudBusy(true);
    try {
      await clearBackupAuth();
      toast("已清除授权码");
      refreshCloud();
    } catch (e) {
      toast(`清除失败：${normalizeError(e).message}`, "error");
    } finally {
      setCloudBusy(false);
    }
  };

  const testConn = async () => {
    setCloudBusy(true);
    try {
      await backupTestConnection();
      toast("连接成功：已登录并打开备份文件夹", "success");
    } catch (e) {
      toast(`连接失败：${normalizeError(e).message}`, "error");
    } finally {
      setCloudBusy(false);
    }
  };

  const doCloudBackup = async () => {
    if (!backupPw) {
      toast("请先输入备份口令", "error");
      return;
    }
    setCloudBusy(true);
    try {
      const r = await cloudBackup(backupPw);
      if (r) {
        toast(
          `已上传 ${r.parts} 个分片到邮箱（${r.providerUsed.toUpperCase()}）· ${(r.bytes / 1024 / 1024).toFixed(1)} MB`,
          "success",
        );
        refreshBackupInfo();
        refreshRemote();
      }
    } catch (e) {
      toast(`云备份失败：${normalizeError(e).message}`, "error");
    } finally {
      setCloudBusy(false);
    }
  };

  const refreshRemote = () => {
    setRemoteSnaps(undefined);
    cloudList()
      .then(setRemoteSnaps)
      .catch((e) => {
        setRemoteSnaps([]);
        toast(`读取远端失败：${normalizeError(e).message}`, "error");
      });
  };

  const restoreFromCloud = async (snapshotId: string) => {
    if (!backupPw) {
      toast("请先输入该备份的口令", "error");
      return;
    }
    setCloudRestoreBusy(true);
    try {
      const path = await cloudFetch(snapshotId);
      const preview = await previewRestore(path, backupPw);
      setRestoreCtx({ path, preview });
      setRestoreStrategy("conflict");
      setRestoreOpen(true);
    } catch (e) {
      toast(`下载/解密失败：${normalizeError(e).message}`, "error");
    } finally {
      setCloudRestoreBusy(false);
    }
  };

  const deleteCloud = async (snapshotId: string) => {
    setCloudBusy(true);
    try {
      const n = await cloudDelete(snapshotId);
      toast(`已删除该快照的 ${n} 封邮件`, "success");
      refreshRemote();
    } catch (e) {
      toast(`删除失败：${normalizeError(e).message}`, "error");
    } finally {
      setCloudBusy(false);
    }
  };

  const refreshConflicts = () => {
    listConflicts()
      .then(setConflicts)
      .catch(() => setConflicts([]));
  };

  const doPurgeConflict = async (id: string) => {
    try {
      await softDelete(id);
      refreshConflicts();
      toast("冲突副本已移入回收站");
    } catch (e) {
      toast(`删除失败：${normalizeError(e).message}`, "error");
    }
  };

  // 打开相关分组时拉取真实状态（应用锁、数据目录/快照、备份信息、冲突副本）。
  useEffect(() => {
    if (group === "隐私与安全") refreshLock();
    if (group === "数据管理") {
      refreshDirs();
      refreshConflicts();
    }
    if (group === "备份与恢复") {
      refreshBackupInfo();
      refreshCloud();
    }
  }, [group]);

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
              <Row
                label="顶部天气"
                hint="默认关闭。开启并填写城市后才会联网（素笺唯一的网络请求），失败时自动隐藏。"
              >
                <Toggle
                  checked={s.weatherEnabled}
                  onChange={(v) => set({ weatherEnabled: v })}
                  label="顶部天气"
                />
              </Row>
              {s.weatherEnabled && (
                <Row label="天气城市" hint="用于首页日期旁的温度，30 分钟内复用缓存。">
                  <TextInput
                    aria-label="天气城市"
                    placeholder="例如：杭州"
                    value={s.weatherCity}
                    onChange={(e) => set({ weatherCity: e.currentTarget.value })}
                  />
                </Row>
              )}
              <Row label="正文文字" hint="只影响日记正文。">
                <SelectInput
                  aria-label="正文字体"
                  value={s.bodyFont}
                  onChange={(e) =>
                    set({ bodyFont: e.currentTarget.value as UserSettings["bodyFont"] })
                  }
                >
                  <option value="serif">宋体 / 衬线</option>
                  <option value="system">系统无衬线</option>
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
                  <option value="standard">标准 · 20px</option>
                  <option value="small">稍小 · 18px</option>
                  <option value="large">稍大 · 22px</option>
                  <option value="xl">最大 · 24px</option>
                </SelectInput>
              </Row>
            </div>
          )}

          {group === "写作" && (
            <div className="sj-set-group">
              <h3>写作空间</h3>
              <Row label="显示每日题记" hint="标题为空时显示一句题记，开始书写后自动让位给正文。">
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
              <h3>备份与恢复</h3>
              <p className="sj-page-sub">
                本地优先，备份默认关闭。可选择<b>普通备份</b>（明文
                <code>.sujian</code>，可跨设备带走）或<b>加密备份</b>（Argon2id + AES-256-GCM 的
                <code>.sujianx</code>，<b>口令不存储、不可找回</b>
                ，忘记口令将无法恢复）。邮箱备份不是实时同步，失败不影响本地日记。
              </p>
              <Row label="加密备份" hint="关闭＝普通备份（.sujian）；开启＝加密备份（.sujianx）。">
                <Toggle checked={encrypt} onChange={setEncrypt} label="加密备份" />
              </Row>

              {!encrypt ? (
                <>
                  <Row
                    label="导出全量数据"
                    hint="打包全部日记、分类与媒体为 .sujian 保存到本地，可跨设备带走。"
                  >
                    <Button loading={bundleBusy} onClick={doExportBundle}>
                      导出
                    </Button>
                  </Row>
                  <Row
                    label="导入数据"
                    hint="从 .sujian 包导入；导入前先校验并预览。同键冲突不覆盖，按你的选择跳过或保留为可见副本。"
                  >
                    <Button disabled={bundleBusy} onClick={startImport}>
                      选择并导入
                    </Button>
                  </Row>
                </>
              ) : (
                <>
                  <Row label="上次备份" hint="最近一次成功生成的加密备份。">
                    {lastBk === undefined ? (
                      <span className="sj-note">读取中…</span>
                    ) : lastBk ? (
                      <span
                        className="sj-note"
                        style={{
                          display: "inline-flex",
                          gap: 10,
                          alignItems: "center",
                          flexWrap: "wrap",
                        }}
                      >
                        <span>
                          {new Date(lastBk.atMs).toLocaleString()} · {lastBk.entries} 篇 ·{" "}
                          {lastBk.path.split(/[\\/]/).pop()}
                        </span>
                        <Button variant="ghost" onClick={doRevealBackup}>
                          打开位置
                        </Button>
                      </span>
                    ) : (
                      <span className="sj-note">尚无备份</span>
                    )}
                  </Row>
                  <Row label="备份口令" hint="用于派生加密密钥，仅本次使用，不落盘、不写入日志。">
                    <TextInput
                      type="password"
                      aria-label="备份口令"
                      value={backupPw}
                      onChange={(e) => setBackupPw(e.currentTarget.value)}
                      placeholder="设置一个强口令"
                      autoComplete="new-password"
                    />
                  </Row>
                  <Row
                    label="创建加密备份"
                    hint="把全部日记与媒体加密为 .sujianx，保存到本地（本阶段不外发邮箱）。"
                  >
                    <Button loading={creating} disabled={!backupPw} onClick={doCreateBackup}>
                      生成 .sujianx
                    </Button>
                  </Row>
                  <Row
                    label="从加密备份恢复"
                    hint="选择 .sujianx，先解密做差异预览并确认，再合并；同键冲突不覆盖，保留可见副本或按你选择跳过。"
                  >
                    <Button disabled={!backupPw} onClick={startRestore}>
                      选择并预览
                    </Button>
                  </Row>

                  <h3 style={{ marginTop: 18 }}>邮箱云备份（QQ 邮箱）</h3>
                  <p className="sj-page-sub">
                    把加密后的 <code>.sujianx</code> 分片作为邮件存进你的 QQ 邮箱专用文件夹。
                    默认关闭；<b>内容离开设备前已加密</b>，邮箱只存密文，且不是实时同步。授权码存系统凭据管理器，
                    不写入配置或日志。
                  </p>
                  {cloudCfg && (
                    <>
                      <Row label="开启邮箱备份" hint="关闭时绝不发起任何网络请求（零外联）。">
                        <Toggle
                          checked={cloudCfg.enabled}
                          onChange={(v) => patchCloud({ enabled: v })}
                          label="开启邮箱备份"
                        />
                      </Row>
                      <Row label="传输通道" hint="IMAP 为主（APPEND/SEARCH/FETCH/删除）；可启用 SMTP 兜底。">
                        <SelectInput
                          aria-label="传输通道"
                          value={cloudCfg.provider}
                          onChange={(e) =>
                            patchCloud({ provider: e.currentTarget.value as BackupConfigDTO["provider"] })
                          }
                        >
                          <option value="local">仅本地</option>
                          <option value="imap">IMAP</option>
                          <option value="smtp">SMTP</option>
                        </SelectInput>
                      </Row>
                      <Row label="邮箱地址" hint="发件=收件，使用你自有邮箱（不暴露应用身份）。">
                        <TextInput
                          value={cloudCfg.email}
                          onChange={(e) => patchCloud({ email: e.currentTarget.value })}
                          placeholder="you@qq.com"
                          aria-label="邮箱地址"
                        />
                      </Row>
                      <Row label="备份文件夹" hint="邮箱内用于存放备份邮件的专用文件夹。">
                        <TextInput
                          value={cloudCfg.folder}
                          onChange={(e) => patchCloud({ folder: e.currentTarget.value })}
                          aria-label="备份文件夹"
                        />
                      </Row>
                      <Row label="IMAP 服务器" hint="默认 imap.qq.com : 993。">
                        <span style={{ display: "inline-flex", gap: 8 }}>
                          <TextInput
                            value={cloudCfg.imapHost}
                            onChange={(e) => patchCloud({ imapHost: e.currentTarget.value })}
                            aria-label="IMAP 主机"
                          />
                          <TextInput
                            type="number"
                            value={String(cloudCfg.imapPort)}
                            onChange={(e) => patchCloud({ imapPort: Number(e.currentTarget.value) || 0 })}
                            aria-label="IMAP 端口"
                            style={{ width: 96 }}
                          />
                        </span>
                      </Row>
                      <Row label="SMTP 服务器" hint="默认 smtp.qq.com : 465（465 隐式 TLS，587 STARTTLS）。">
                        <span style={{ display: "inline-flex", gap: 8 }}>
                          <TextInput
                            value={cloudCfg.smtpHost}
                            onChange={(e) => patchCloud({ smtpHost: e.currentTarget.value })}
                            aria-label="SMTP 主机"
                          />
                          <TextInput
                            type="number"
                            value={String(cloudCfg.smtpPort)}
                            onChange={(e) => patchCloud({ smtpPort: Number(e.currentTarget.value) || 0 })}
                            aria-label="SMTP 端口"
                            style={{ width: 96 }}
                          />
                        </span>
                      </Row>
                      <Row label="分片大小 / 保留份数" hint="按邮箱大小上限分片；远端超出保留份数自动删最旧。">
                        <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                          <TextInput
                            type="number"
                            value={String(Math.round(cloudCfg.maxShardBytes / 1024))}
                            onChange={(e) =>
                              patchCloud({ maxShardBytes: (Number(e.currentTarget.value) || 0) * 1024 })
                            }
                            aria-label="分片大小KB"
                            style={{ width: 110 }}
                          />
                          <span className="sj-note">KB × 保留</span>
                          <TextInput
                            type="number"
                            value={String(cloudCfg.keepSnapshots)}
                            onChange={(e) => patchCloud({ keepSnapshots: Number(e.currentTarget.value) || 0 })}
                            aria-label="保留份数"
                            style={{ width: 72 }}
                          />
                          <span className="sj-note">份</span>
                        </span>
                      </Row>
                      <Row label="SMTP 兜底" hint="IMAP APPEND 失败时改用 SMTP 发信到自有邮箱。">
                        <Toggle
                          checked={cloudCfg.smtpFallback}
                          onChange={(v) => patchCloud({ smtpFallback: v })}
                          label="SMTP 兜底"
                        />
                      </Row>
                      <Row label="保存设置" hint="保存邮箱/文件夹/服务器/分片/保留等配置（不含授权码）。">
                        <Button loading={cloudBusy} onClick={saveCloud}>
                          保存设置
                        </Button>
                      </Row>
                      <Row
                        label="授权码"
                        hint={
                          cloudHasAuth
                            ? "已保存于系统凭据管理器。"
                            : "在 QQ 邮箱设置开启 IMAP/SMTP 后获取的授权码（非登录密码）。"
                        }
                      >
                        <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                          <TextInput
                            type="password"
                            value={authInput}
                            onChange={(e) => setAuthInput(e.currentTarget.value)}
                            placeholder={cloudHasAuth ? "已保存（留空不改）" : "IMAP/SMTP 授权码"}
                            autoComplete="new-password"
                            aria-label="授权码"
                          />
                          <Button disabled={cloudBusy || !authInput.trim()} onClick={saveAuth}>
                            保存
                          </Button>
                          {cloudHasAuth && (
                            <Button variant="ghost" disabled={cloudBusy} onClick={clearAuth}>
                              清除
                            </Button>
                          )}
                        </span>
                      </Row>
                      <Row label="连接自检" hint="登录并打开/创建备份文件夹，验证邮箱与授权码是否可用。">
                        <Button disabled={cloudBusy || !cloudHasAuth} onClick={testConn}>
                          测试连接
                        </Button>
                      </Row>
                      <Row label="立即上传" hint="用上方口令生成 .sujianx 并分片上传（需先开启并保存设置）。">
                        <Button
                          loading={cloudBusy}
                          disabled={!cloudCfg.enabled || !backupPw}
                          onClick={doCloudBackup}
                        >
                          上传云备份
                        </Button>
                      </Row>
                      <Row label="远端快照" hint="列出邮箱中的备份（按分片归组），可恢复或删除。">
                        <Button disabled={cloudBusy} onClick={refreshRemote}>
                          刷新列表
                        </Button>
                      </Row>
                      {remoteSnaps !== undefined && (
                        <div className="sj-cloud-list">
                          {remoteSnaps.length === 0 ? (
                            <p className="sj-note">远端暂无备份。</p>
                          ) : (
                            remoteSnaps.map((rs) => (
                              <div className="sj-cloud-row" key={rs.snapshotId}>
                                <span className="sj-cloud-meta">
                                  {rs.dateMs ? new Date(rs.dateMs).toLocaleString() : "（未知时间）"} ·{" "}
                                  {(rs.bundleLen / 1024 / 1024).toFixed(1)} MB · {rs.have}/{rs.total} 片
                                  {rs.complete ? "" : "（不完整）"}
                                </span>
                                <span className="sj-cloud-acts">
                                  <Button
                                    variant="ghost"
                                    disabled={cloudRestoreBusy || !rs.complete}
                                    onClick={() => restoreFromCloud(rs.snapshotId)}
                                  >
                                    恢复
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    disabled={cloudBusy}
                                    onClick={() => deleteCloud(rs.snapshotId)}
                                  >
                                    删除
                                  </Button>
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )}
          {group === "隐私与安全" && (
            <div className="sj-set-group">
              <h3>隐私与安全</h3>
              <p className="sj-page-sub">
                应用锁在设备上增加一道口令门禁（PIN 经 Argon2id 哈希存储，不保存明文、无法找回）；
                生物识别属真机/平台能力，本阶段未接入。
              </p>
              {lockOn === null ? (
                <p className="sj-note">正在读取应用锁状态…</p>
              ) : lockOn ? (
                <>
                  <Row label="应用锁" hint="当前已开启。">
                    <span className="sj-cat-has">已开启</span>
                  </Row>
                  <Row label="关闭应用锁" hint="需输入当前 PIN。">
                    <div className="sj-import-strategy">
                      <TextInput
                        type="password"
                        inputMode="numeric"
                        aria-label="当前 PIN"
                        value={lockOffPin}
                        onChange={(e) => setLockOffPin(digits(e.currentTarget.value))}
                        placeholder="当前 PIN"
                      />
                      <Button loading={lockBusy} disabled={!lockOffPin} onClick={disableLock}>
                        关闭
                      </Button>
                    </div>
                  </Row>
                </>
              ) : (
                <>
                  <Row label="开启应用锁" hint="设置 4–8 位数字 PIN。">
                    <div className="sj-import-strategy">
                      <TextInput
                        type="password"
                        inputMode="numeric"
                        aria-label="新 PIN"
                        value={lockPin}
                        onChange={(e) => setLockPin(digits(e.currentTarget.value))}
                        placeholder="新 PIN"
                      />
                      <TextInput
                        type="password"
                        inputMode="numeric"
                        aria-label="确认 PIN"
                        value={lockConfirm}
                        onChange={(e) => setLockConfirm(digits(e.currentTarget.value))}
                        placeholder="再次输入"
                      />
                      <Button loading={lockBusy} disabled={!lockPin} onClick={enableLock}>
                        开启应用锁
                      </Button>
                    </div>
                  </Row>
                </>
              )}
            </div>
          )}
          {group === "数据管理" && (
            <div className="sj-set-group">
              <h3>数据管理</h3>
              <Row label="数据目录" hint="本地优先：日记数据库、媒体与快照都在本机此目录。">
                <div className="sj-import-strategy">
                  <small className="sj-note">{dirs?.dataDir ?? "读取中…"}</small>
                  <Button onClick={doOpenDir}>打开目录</Button>
                </div>
              </Row>
              <Row
                label="本地快照"
                hint="用 VACUUM INTO 生成一致性数据库副本；加密备份请在「备份与恢复」中生成 .sujianx。"
              >
                <div className="sj-import-strategy">
                  <Button loading={snapBusy} onClick={doCreateSnapshot}>
                    创建快照
                  </Button>
                  <small className="sj-note">当前 {snaps?.length ?? 0} 个本地快照</small>
                </div>
              </Row>
              <Row label="导出诊断包" hint="仅运行环境元信息，保存到系统下载目录。">
                <Button loading={exporting} onClick={exportDiagnostics}>
                  导出诊断
                </Button>
              </Row>
              <Row
                label="冲突副本"
                hint="导入/恢复产生的同日同分类重复条目会保留为可见副本，可在此清理。"
              >
                <Button onClick={refreshConflicts}>查看</Button>
              </Row>
              {conflicts && (
                <div className="sj-trash">
                  {conflicts.length === 0 ? (
                    <p className="sj-note">没有冲突副本。</p>
                  ) : (
                    conflicts.map((t) => (
                      <div key={t.id} className="sj-trash-row">
                        <span>
                          {fmtDate(t.entryDate)} · {labelOf(categories, t.categoryKey)}
                          {t.title ? ` · ${t.title}` : ""}
                        </span>
                        <span className="sj-trash-actions">
                          <button
                            type="button"
                            className="sj-cat-del sj-cat-del--danger"
                            onClick={() => doPurgeConflict(t.id)}
                          >
                            移入回收站
                          </button>
                        </span>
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

      {importCtx && (
        <Dialog
          open={importOpen}
          onClose={() => setImportOpen(false)}
          title="确认导入"
          description={`该包导出于 ${new Date(importCtx.preview.exportedAt).toLocaleString()}（素笺 v${importCtx.preview.appVersion}），含 ${importCtx.preview.entries} 篇、${importCtx.preview.categories} 个分类、${importCtx.preview.media} 个媒体。`}
          footer={
            <>
              <Button onClick={() => setImportOpen(false)}>取消</Button>
              <Button variant="primary" loading={importing} onClick={doImport}>
                导入
              </Button>
            </>
          }
        >
          <div className="sj-import-summary">
            <p>
              目标库中：
              {importCtx.preview.conflictEntries > 0
                ? `有 ${importCtx.preview.conflictEntries} 篇与现有日记同日期同分类冲突`
                : "无同键冲突"}
              {importCtx.preview.newCategories > 0
                ? `；${importCtx.preview.newCategories} 个分类将被新建`
                : ""}
              {importCtx.preview.duplicateMedia > 0
                ? `；${importCtx.preview.duplicateMedia} 个媒体已存在将复用`
                : ""}
              。
            </p>
            {importCtx.preview.conflictEntries > 0 && (
              <label className="sj-import-strategy">
                <span>冲突处理方式</span>
                <SelectInput
                  aria-label="冲突处理方式"
                  value={strategy}
                  onChange={(e) => setStrategy(e.currentTarget.value as ImportStrategy)}
                >
                  <option value="conflict">保留两份（冲突项存为可见副本）</option>
                  <option value="skip">跳过冲突项（保留本机现有）</option>
                </SelectInput>
              </label>
            )}
            <p className="sj-note">
              导入在单个事务中完成，任何一步失败都会整体回滚，绝不覆盖你已有的日记。
            </p>
          </div>
        </Dialog>
      )}

      {restoreCtx && (
        <Dialog
          open={restoreOpen}
          onClose={() => setRestoreOpen(false)}
          title="确认从加密备份恢复"
          description={`快照 ${restoreCtx.preview.snapshotId}，导出于 ${new Date(restoreCtx.preview.exportedAt).toLocaleString()}（素笺 v${restoreCtx.preview.appVersion}），含 ${restoreCtx.preview.entries} 篇、${restoreCtx.preview.categories} 个分类、${restoreCtx.preview.media} 个媒体。口令已通过校验。`}
          footer={
            <>
              <Button onClick={() => setRestoreOpen(false)}>取消</Button>
              <Button variant="primary" loading={restoring} onClick={doRestoreMerge}>
                确认恢复
              </Button>
            </>
          }
        >
          <div className="sj-import-summary">
            <p>
              目标库中：
              {restoreCtx.preview.conflictEntries > 0
                ? `有 ${restoreCtx.preview.conflictEntries} 篇与现有日记同日期同分类冲突`
                : "无同键冲突"}
              {restoreCtx.preview.newCategories > 0
                ? `；${restoreCtx.preview.newCategories} 个分类将被新建`
                : ""}
              {restoreCtx.preview.duplicateMedia > 0
                ? `；${restoreCtx.preview.duplicateMedia} 个媒体已存在将复用`
                : ""}
              。
            </p>
            {restoreCtx.preview.conflictEntries > 0 && (
              <label className="sj-import-strategy">
                <span>冲突处理方式</span>
                <SelectInput
                  aria-label="冲突处理方式"
                  value={restoreStrategy}
                  onChange={(e) => setRestoreStrategy(e.currentTarget.value as ImportStrategy)}
                >
                  <option value="conflict">保留两份（冲突项存为可见副本）</option>
                  <option value="skip">跳过冲突项（保留本机现有）</option>
                </SelectInput>
              </label>
            )}
            <p className="sj-note">
              恢复先解密到 staging 再预览，确认后才合并；失败整体回滚，绝不覆盖你已有的日记。
            </p>
          </div>
        </Dialog>
      )}

      <Dialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空所有数据？"
        description="将把本机全部日记移入回收站，30 天内可在「回收站」恢复，超期后不可恢复。媒体随条目一并进入撤销窗口。此操作会真实执行。"
        footer={
          <>
            <Button onClick={() => setClearOpen(false)}>取消</Button>
            <Button variant="destructive" loading={clearing} onClick={doClearData}>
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
