import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Dialog, Icon, SelectInput, TextInput, Toggle, useToast } from "../../components";
import {
  appLockDisable,
  appLockSet,
  appLockStatus,
  backupTestConnection,
  clearBackupAuth,
  clearBackupPassword,
  clearData,
  cloudBackup,
  cloudDelete,
  cloudFetch,
  cloudFullRestore,
  cloudList,
  cloudPrune,
  cloudPruneAll,
  collectDiagnostics,
  createBackup,
  createSnapshot,
  dataDirs,
  diagnosticsFileName,
  downloadJson,
  exportBundle,
  getBackupConfig,
  getBackupPasswordStatus,
  importBundle,
  isTauri,
  lastBackup,
  listConflicts,
  listSnapshots,
  normalizeError,
  onCloudBackupProgress,
  type CloudProgress,
  openDataDir,
  revealPath,
  pickExportPath,
  pickImportPath,
  pickRestorePath,
  previewImportBundle,
  previewRestore,
  restoreBackup,
  saveBackupConfig,
  saveBackupPassword,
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
import MemoCategoriesPanel from "./MemoCategoriesPanel";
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
  "备份与云存储",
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
  // 备份方式：默认加密（本地与云端共用同一套加密体系）。
  const [encrypt, setEncrypt] = useState(true);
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
  const [fullRestoreSnap, setFullRestoreSnap] = useState<RemoteSnapshotDTO | null>(null);
  const [cloudProgress, setCloudProgress] = useState<CloudProgress | null>(null);
  const [cloudFullOpen, setCloudFullOpen] = useState(false);
  const [cloudImportOpen, setCloudImportOpen] = useState(false);
  const [pruneAllOpen, setPruneAllOpen] = useState(false);
  const [pruneAllBusy, setPruneAllBusy] = useState(false);
  // 口令模式：persistent＝存系统安全区自动使用；once＝每次弹窗、用完即毁。
  const [pwMode, setPwMode] = useState<"persistent" | "once">("persistent");
  const [hasPw, setHasPw] = useState(false);
  const [pwModal, setPwModal] = useState<{ open: boolean; purpose: "set" | "change" | "once" }>({
    open: false,
    purpose: "once",
  });
  const pwResolver = useRef<((pw: string | null) => void) | null>(null);
  const [pwInput, setPwInput] = useState("");
  const [pwInput2, setPwInput2] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, 8);

  const set = useCallback((patch: Partial<UserSettings>) => setSettings(patch), []);

  // 联网总开关：关闭后所有需要联网的功能禁用并给出红色叉号提示。
  const netOn = s.networkEnabled;
  const netHint = !netOn ? (
    <p className="sj-danger sj-net-hint">
      <Icon name="x-circle" size={15} className="sj-ic" /> 在隐私与安全中打开联网后可进行该选项设置
    </p>
  ) : null;

  // ---------- 口令模式与弹窗 ----------
  // 把加密/口令模式写回云端配置并持久化（配置为唯一真源，跨重启保留）。
  const persistBackupPrefs = useCallback(
    (next: { encrypt?: boolean; pwMode?: "persistent" | "once" }) => {
      setCloudCfg((c) => {
        if (!c) return c;
        const merged = {
          ...c,
          ...(next.encrypt !== undefined ? { encrypt: next.encrypt } : {}),
          ...(next.pwMode ? { passwordMode: next.pwMode } : {}),
        };
        void saveBackupConfig(merged).catch(() => {});
        return merged;
      });
    },
    [],
  );

  const onToggleEncrypt = (v: boolean) => {
    setEncrypt(v);
    persistBackupPrefs({ encrypt: v });
  };

  const askPassword = (purpose: "set" | "change" | "once") =>
    new Promise<string | null>((resolve) => {
      pwResolver.current = resolve;
      setPwInput("");
      setPwInput2("");
      setPwModal({ open: true, purpose });
    });

  const closePwModal = (pw: string | null) => {
    setPwModal((m) => ({ ...m, open: false }));
    const r = pwResolver.current;
    pwResolver.current = null;
    setPwInput("");
    setPwInput2("");
    r?.(pw);
  };

  const confirmPwModal = async () => {
    const { purpose } = pwModal;
    if (!pwInput) {
      toast("请输入口令", "error");
      return;
    }
    if ((purpose === "set" || purpose === "change") && pwInput !== pwInput2) {
      toast("两次输入的口令不一致", "error");
      return;
    }
    setPwBusy(true);
    try {
      if (purpose === "set" || purpose === "change") {
        await saveBackupPassword(pwInput);
        setHasPw(true);
        toast("备份口令已保存到系统安全区", "success");
        closePwModal(pwInput);
      } else {
        // 一次性：把口令交给调用方，弹窗关闭即从本地状态销毁
        const pw = pwInput;
        closePwModal(pw);
      }
    } catch (e) {
      toast(`保存失败：${normalizeError(e).message}`, "error");
    } finally {
      setPwBusy(false);
    }
  };

  // 取本次操作应传给后端的口令：明文→""；持久→""（后端读安全区）；一次性→弹窗输入。
  // 返回 null 表示用户取消。
  const getOpPassword = async (): Promise<string | null> => {
    if (!encrypt) return "";
    if (pwMode === "persistent") {
      if (!hasPw) {
        const pw = await askPassword("set");
        if (pw == null) return null;
        return "";
      }
      return "";
    }
    return await askPassword("once");
  };

  const switchPwMode = async (mode: "persistent" | "once") => {
    if (mode === pwMode) return;
    if (mode === "once") {
      try {
        await clearBackupPassword();
      } catch {
        /* 无已存口令时忽略 */
      }
      setHasPw(false);
      setPwMode("once");
      persistBackupPrefs({ pwMode: "once" });
      toast("已切换为一次性模式，安全区中的口令已清除", "success");
    } else {
      const pw = await askPassword("set");
      if (pw == null) return; // 取消则不切换
      setPwMode("persistent");
      persistBackupPrefs({ pwMode: "persistent" });
      toast("已切换为持久模式，口令已保存到系统安全区", "success");
    }
  };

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
    const pw = await getOpPassword();
    if (pw === null) return;
    setCreating(true);
    try {
      const s = await createBackup(pw);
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
    try {
      const path = await pickRestorePath();
      if (!path) return; // 取消
      const pw = await getOpPassword();
      if (pw === null) return;
      const preview = await previewRestore(path, pw); // 口令错误 / 篡改在此失败
      setBackupPw(pw); // 暂存供合并步骤复用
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
      toast("应用锁已开启", "success");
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
        setEncrypt(v.config.encrypt ?? true);
        setPwMode(v.config.passwordMode === "once" ? "once" : "persistent");
      })
      .catch(() => setCloudCfg(null));
    getBackupPasswordStatus()
      .then(setHasPw)
      .catch(() => setHasPw(false));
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

  const doCloudBackup = async (full = false) => {
    const pw = await getOpPassword();
    if (pw === null) return;
    setCloudBusy(true);
    setCloudProgress({ stage: "pack", done: 0, total: 0, bytes: 0 });
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await onCloudBackupProgress(setCloudProgress);
      const r = await cloudBackup(pw, encrypt, full);
      if (r) {
        toast(
          full
            ? `已全量重传：${r.uploaded} 个对象（共 ${r.parts} 封邮件 · ${(r.bytes / 1024 / 1024).toFixed(1)} MB）`
            : `已上传：新增 ${r.uploaded} 个对象、跳过 ${r.skipped} 个未变对象（共 ${r.parts} 封邮件 · ${(r.bytes / 1024 / 1024).toFixed(1)} MB）`,
          "success",
        );
        refreshBackupInfo();
        refreshRemote();
      }
    } catch (e) {
      toast(`云备份失败：${normalizeError(e).message}`, "error");
    } finally {
      unlisten?.();
      setCloudProgress(null);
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

  const openCloudImport = () => {
    setCloudImportOpen(true);
    refreshRemote();
  };

  const restoreFromCloud = async (snapshotId: string) => {
    setCloudRestoreBusy(true);
    try {
      const bundle = await cloudFetch(snapshotId);
      if (bundle.encrypted) {
        const pw = await getOpPassword();
        if (pw === null) return;
        const preview = await previewRestore(bundle.path, pw);
        setBackupPw(pw);
        setRestoreCtx({ path: bundle.path, preview });
        setRestoreStrategy("conflict");
        setRestoreOpen(true);
      } else {
        const preview = await previewImportBundle(bundle.path);
        setImportCtx({ path: bundle.path, preview });
        setStrategy("conflict");
        setImportOpen(true);
      }
    } catch (e) {
      toast(`下载失败：${normalizeError(e).message}`, "error");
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

  // 全量备份（读取）：清空本地全部日记后按所选快照完整还原。破坏性，弹窗确认后执行。
  const fullRestoreFromCloud = async (snapshotId: string) => {
    const pw = await getOpPassword();
    if (pw === null) return;
    setCloudRestoreBusy(true);
    try {
      const r = await cloudFullRestore(snapshotId, pw);
      toast(`已全量还原 ${r.entriesImported} 篇`, "success");
      refreshBackupInfo();
    } catch (e) {
      toast(`全量还原失败：${normalizeError(e).message}`, "error");
    } finally {
      setCloudRestoreBusy(false);
    }
  };

  const doPrune = async () => {
    setCloudBusy(true);
    try {
      const n = await cloudPrune(1);
      toast(
        n > 0 ? `已清理旧备份，删除 ${n} 封邮件（只保留最新一份）` : "没有需要清理的旧备份",
        "success",
      );
      refreshRemote();
    } catch (e) {
      toast(`清理失败：${normalizeError(e).message}`, "error");
    } finally {
      setCloudBusy(false);
    }
  };

  const doPruneAll = async () => {
    setPruneAllBusy(true);
    try {
      const n = await cloudPruneAll();
      toast(n > 0 ? `已清空云端备份，删除 ${n} 封邮件` : "云端没有本应用的备份邮件", "success");
      setPruneAllOpen(false);
      refreshRemote();
    } catch (e) {
      toast(`清空失败：${normalizeError(e).message}`, "error");
    } finally {
      setPruneAllBusy(false);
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
    if (group === "备份与云存储") {
      refreshBackupInfo();
      refreshCloud();
    }
  }, [group]);

  return (
    <section className="sj-page sj-page--wide">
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
              <div className="sj-set-card__label">外观</div>
              <div className="sj-set-card">
                <Row label="主题" hint="跟随系统会自动切换深浅色。">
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
                <Row label="纸张质感" hint="极轻微纸纹，不影响阅读。">
                  <Toggle
                    checked={s.paperTexture}
                    onChange={(v) => set({ paperTexture: v })}
                    label="纸张质感"
                  />
                </Row>
                <Row label="顶部天气" hint="开启并填写城市后联网获取。">
                  <Toggle
                    checked={s.weatherEnabled}
                    onChange={(v) => set({ weatherEnabled: v })}
                    label="顶部天气"
                    disabled={!netOn}
                  />
                </Row>
                {s.weatherEnabled && (
                  <Row label="天气城市" hint="首页日期旁显示温度。">
                    <TextInput
                      aria-label="天气城市"
                      placeholder="例如：杭州"
                      value={s.weatherCity}
                      onChange={(e) => set({ weatherCity: e.currentTarget.value })}
                      disabled={!netOn}
                    />
                  </Row>
                )}
                {!netOn && <div className="sj-set-row sj-set-row--hintonly">{netHint}</div>}
              </div>
              <div className="sj-set-card__label">正文</div>
              <div className="sj-set-card">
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
            </div>
          )}

          {group === "写作" && (
            <div className="sj-set-group">
              <div className="sj-set-card__label">书写</div>
              <div className="sj-set-card">
                <Row label="显示每日题记" hint="标题为空时显示，开始书写后隐藏。">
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
            </div>
          )}

          {group === "分类管理" && (
            <>
              <CategoriesPanel />
              <MemoCategoriesPanel />
            </>
          )}
          {group === "备份与云存储" && (
            <div className="sj-set-group">
              {/* 区块 1：安全与加密 */}
              <div className="sj-bk-block">
                <div className="sj-bk-head">
                  <Icon name="lock" size={16} className="sj-ic" /> 安全与加密
                </div>
                <Row label="加密备份" hint="本地与云端备份统一加密。">
                  <Toggle checked={encrypt} onChange={onToggleEncrypt} label="加密备份" />
                </Row>
                {encrypt && (
                  <>
                    <Row
                      label="口令保存方式"
                      hint="持久＝存于系统安全区自动使用；一次性＝每次输入。"
                    >
                      <div className="sj-seg" role="radiogroup" aria-label="口令保存方式">
                        <button
                          type="button"
                          className={"sj-seg__btn" + (pwMode === "persistent" ? " is-active" : "")}
                          aria-pressed={pwMode === "persistent"}
                          onClick={() => switchPwMode("persistent")}
                        >
                          持久保存
                        </button>
                        <button
                          type="button"
                          className={"sj-seg__btn" + (pwMode === "once" ? " is-active" : "")}
                          aria-pressed={pwMode === "once"}
                          onClick={() => switchPwMode("once")}
                        >
                          一次性使用
                        </button>
                      </div>
                    </Row>
                    {pwMode === "persistent" ? (
                      <Row
                        label="口令状态"
                        hint={
                          hasPw ? "已保存在系统安全凭证中，仅在本机使用。" : "尚未设置备份口令。"
                        }
                      >
                        {hasPw ? (
                          <Button
                            variant="secondary"
                            disabled={cloudBusy}
                            onClick={() => void askPassword("change")}
                          >
                            修改备份口令
                          </Button>
                        ) : (
                          <Button
                            variant="primary"
                            disabled={cloudBusy}
                            onClick={() => void askPassword("set")}
                          >
                            设置备份口令
                          </Button>
                        )}
                      </Row>
                    ) : (
                      <p className="sj-warn">
                        每次备份或恢复时均需临时输入口令。系统绝不保存，用完即毁。
                      </p>
                    )}
                    <p className="sj-danger">
                      <Icon name="alert-bell" size={15} className="sj-ic" />{" "}
                      口令不存储、无法找回；请务必牢记。
                    </p>
                  </>
                )}
              </div>

              {/* 区块 2：本地备份 */}
              <div className="sj-bk-block">
                <div className="sj-bk-head">
                  <Icon name="storage-box" size={16} className="sj-ic" /> 本地备份
                </div>
                {encrypt ? (
                  <>
                    <Row label="最近一次备份" hint="包含日记、媒体与分类。" top>
                      {lastBk === undefined ? (
                        <span className="sj-note">读取中…</span>
                      ) : lastBk ? (
                        <span className="sj-ctl">
                          <span>
                            {new Date(lastBk.atMs).toLocaleString()}（加密）· {lastBk.entries} 篇 ·{" "}
                            {lastBk.path.split(/[\\/]/).pop()}
                          </span>
                          <Button variant="secondary" onClick={doRevealBackup}>
                            <Icon name="open-folder" size={16} className="sj-ic" /> 打开所在文件夹
                          </Button>
                        </span>
                      ) : (
                        <span className="sj-note">尚无备份</span>
                      )}
                    </Row>
                    <Row label="生成加密备份" hint="把全部日记与媒体加密后保存到本地。">
                      <Button variant="primary" loading={creating} onClick={doCreateBackup}>
                        生成加密备份
                      </Button>
                    </Row>
                    <Row label="从本地恢复" hint="先预览差异，再合并；同键冲突不覆盖。">
                      <Button onClick={startRestore}>从本地恢复</Button>
                    </Row>
                  </>
                ) : (
                  <>
                    <Row
                      label="导出全量数据"
                      hint="打包全部日记、分类与媒体保存到本地，可跨设备带走。"
                    >
                      <Button variant="primary" loading={bundleBusy} onClick={doExportBundle}>
                        导出
                      </Button>
                    </Row>
                    <Row
                      label="从本地导入"
                      hint="从备份包导入；导入前先校验并预览。同键冲突不覆盖。"
                    >
                      <Button disabled={bundleBusy} onClick={startImport}>
                        选择并导入
                      </Button>
                    </Row>
                  </>
                )}
              </div>

              {/* 区块 3：云端备份 */}
              <div className="sj-bk-block">
                <div className="sj-bk-head">
                  <Icon name="cloud" size={16} className="sj-ic" /> 云端备份
                </div>
                {cloudCfg ? (
                  <>
                    <Row label="启用云端备份" hint="默认关闭；开启后才会联网。">
                      <Toggle
                        checked={cloudCfg.enabled}
                        onChange={(v) =>
                          patchCloud({ enabled: v, ...(v ? { provider: "imap" as const } : {}) })
                        }
                        label="启用云端备份"
                        disabled={!netOn}
                      />
                    </Row>
                    {!netOn && <div className="sj-set-row sj-set-row--hintonly">{netHint}</div>}
                    {cloudCfg.enabled && (
                      <>
                        <Row label="邮箱账号" hint="使用你自有邮箱，不暴露应用身份。" top>
                          <span className="sj-ctl">
                            <TextInput
                              value={cloudCfg.email}
                              onChange={(e) => patchCloud({ email: e.currentTarget.value })}
                              placeholder="you@qq.com"
                              aria-label="邮箱地址"
                            />
                            <Button loading={cloudBusy} disabled={!netOn} onClick={saveCloud}>
                              保存
                            </Button>
                          </span>
                        </Row>
                        <Row label="备份文件夹" hint="用于存放备份邮件的文件夹，建议用 sujian。">
                          <TextInput
                            value={cloudCfg.folder}
                            onChange={(e) => patchCloud({ folder: e.currentTarget.value })}
                            aria-label="备份文件夹"
                          />
                        </Row>
                        <Row
                          label="授权码"
                          top
                          wide
                          hint={
                            cloudHasAuth
                              ? "已保存于系统安全凭证。"
                              : "QQ 邮箱的 IMAP/SMTP 授权码，不是登录密码。"
                          }
                        >
                          <span className="sj-ctl">
                            <TextInput
                              type="password"
                              value={authInput}
                              onChange={(e) => setAuthInput(e.currentTarget.value)}
                              placeholder={
                                cloudHasAuth ? "已保存（输入以修改）" : "IMAP/SMTP 授权码"
                              }
                              autoComplete="new-password"
                              aria-label="授权码"
                            />
                            <Button
                              disabled={cloudBusy || !authInput.trim() || !netOn}
                              onClick={saveAuth}
                            >
                              修改
                            </Button>
                            {cloudHasAuth && (
                              <Button
                                variant="secondary"
                                disabled={cloudBusy || !netOn}
                                onClick={clearAuth}
                              >
                                清除
                              </Button>
                            )}
                            <Button
                              variant="secondary"
                              disabled={cloudBusy || !cloudHasAuth || !netOn}
                              onClick={testConn}
                            >
                              <Icon name="plug" size={16} className="sj-ic" /> 测试连接
                            </Button>
                          </span>
                        </Row>
                        <Row label="操作" hint="上传当前数据，或从云端恢复。" top>
                          <span className="sj-ctl">
                            <Button
                              variant="primary"
                              loading={cloudBusy}
                              disabled={!netOn}
                              onClick={() => void doCloudBackup()}
                            >
                              更新备份
                            </Button>
                            <Button
                              variant="secondary"
                              disabled={!cloudHasAuth || !netOn}
                              onClick={openCloudImport}
                            >
                              <Icon name="restore" size={16} className="sj-ic" /> 从云端恢复
                            </Button>
                            <Button
                              variant="ghost"
                              disabled={!cloudHasAuth || !netOn || cloudBusy}
                              onClick={() => setCloudFullOpen(true)}
                            >
                              全量上传
                            </Button>
                          </span>
                        </Row>
                        {cloudProgress && (
                          <div className="sj-cloud-progress" role="status" aria-live="polite">
                            <div className="sj-cloud-progress-label">
                              {cloudProgress.stage === "pack"
                                ? "正在加密并上传…"
                                : `上传中 ${cloudProgress.done}/${cloudProgress.total} 分片`}
                            </div>
                            <div className="sj-cloud-progress-track">
                              <div
                                className={
                                  "sj-cloud-progress-fill" +
                                  (cloudProgress.stage === "pack" ? " is-indeterminate" : "")
                                }
                                style={
                                  cloudProgress.stage === "upload" && cloudProgress.total > 0
                                    ? {
                                        width: `${Math.round(
                                          (cloudProgress.done / cloudProgress.total) * 100,
                                        )}%`,
                                      }
                                    : undefined
                                }
                              />
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <p className="sj-note">云端备份需在桌面应用内配置。</p>
                )}
              </div>

              {/* 区块 4：远端快照列表 */}
              {cloudCfg?.enabled && (
                <div className="sj-bk-block">
                  <div className="sj-bk-head">
                    <Icon name="archive-scrolls" size={16} className="sj-ic" /> 云端历史快照
                  </div>
                  <Row label="快照管理" hint="列出邮箱中的备份，可恢复或删除。" top wide>
                    <span className="sj-ctl">
                      <Button disabled={cloudBusy || !netOn} onClick={refreshRemote}>
                        <Icon name="refresh" size={16} className="sj-ic" /> 刷新列表
                      </Button>
                      <Button variant="secondary" disabled={cloudBusy || !netOn} onClick={doPrune}>
                        <Icon name="trash" size={16} className="sj-ic" /> 清理旧备份
                      </Button>
                      <Button
                        variant="destructive"
                        disabled={cloudBusy || !netOn}
                        onClick={() => setPruneAllOpen(true)}
                      >
                        <Icon name="x-circle" size={16} className="sj-ic" /> 清空云端备份
                      </Button>
                    </span>
                  </Row>
                  {remoteSnaps !== undefined && (
                    <table className="sj-snap-table">
                      <thead>
                        <tr>
                          <th>备份时间</th>
                          <th>大小</th>
                          <th>状态</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {remoteSnaps.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="sj-note">
                              云端暂无备份，请核对邮箱与文件夹设置。
                            </td>
                          </tr>
                        ) : (
                          remoteSnaps.map((rs) => (
                            <tr key={rs.snapshotId}>
                              <td>
                                {rs.dateMs ? new Date(rs.dateMs).toLocaleString() : "（未知时间）"}
                              </td>
                              <td>{(rs.bundleLen / 1024 / 1024).toFixed(1)} MB</td>
                              <td>
                                {rs.complete ? "完整" : `${rs.have}/${rs.total} 片（不完整）`}
                              </td>
                              <td>
                                <span className="sj-cloud-acts">
                                  <Button
                                    variant="secondary"
                                    disabled={cloudRestoreBusy || !rs.complete || !netOn}
                                    onClick={() => restoreFromCloud(rs.snapshotId)}
                                  >
                                    读取更新
                                  </Button>
                                  <Button
                                    variant="primary"
                                    disabled={cloudRestoreBusy || !rs.complete || !netOn}
                                    onClick={() => setFullRestoreSnap(rs)}
                                  >
                                    全量备份
                                  </Button>
                                  <Button
                                    variant="destructive"
                                    disabled={cloudBusy || !netOn}
                                    onClick={() => deleteCloud(rs.snapshotId)}
                                  >
                                    删除
                                  </Button>
                                </span>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          )}
          {group === "隐私与安全" && (
            <div className="sj-set-group">
              <div className="sj-set-card__label">联网</div>
              <div className="sj-set-card">
                <Row label="允许联网" hint="关闭后，天气、云端备份等需要联网的功能将全部禁用。">
                  <Toggle
                    checked={netOn}
                    onChange={(v) => set({ networkEnabled: v })}
                    label="允许联网"
                  />
                </Row>
              </div>
              <div className="sj-set-card__label">应用锁</div>
              <div className="sj-set-card">
                {lockOn === null ? (
                  <p className="sj-note">正在读取应用锁状态…</p>
                ) : lockOn ? (
                  <>
                    <Row label="应用锁" hint="当前已开启。">
                      <span className="sj-cat-has">已开启</span>
                    </Row>
                    <Row label="关闭应用锁" hint="需输入当前 PIN。" top>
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
                    <Row label="开启应用锁" hint="4–8 位数字 PIN，无法找回。">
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
                        <Button
                          variant="primary"
                          loading={lockBusy}
                          disabled={lockPin.length < 4 || lockPin !== lockConfirm}
                          onClick={enableLock}
                        >
                          开启应用锁
                        </Button>
                      </div>
                    </Row>
                  </>
                )}
              </div>
            </div>
          )}
          {group === "数据管理" && (
            <div className="sj-set-group">
              <div className="sj-set-card__label">数据</div>
              <div className="sj-set-card">
                <Row label="数据目录" hint="日记数据库、媒体与快照都保存在本机此目录。" top>
                  <div className="sj-import-strategy">
                    <small className="sj-note">{dirs?.dataDir ?? "读取中…"}</small>
                    <Button onClick={doOpenDir}>打开目录</Button>
                  </div>
                </Row>
                <Row
                  label="本地快照"
                  hint="生成一致性数据库副本；加密备份请在「备份与云存储」中生成。"
                  top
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
                <Row label="冲突副本" hint="导入或恢复产生的重复条目会保留为副本，可在此清理。">
                  <Button onClick={refreshConflicts}>查看</Button>
                </Row>
              </div>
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
              <div className="sj-set-card__label">危险操作</div>
              <div className="sj-set-card">
                <Row label="清空所有数据" hint="移入回收站，30 天后永久删除。">
                  <Button variant="destructive" onClick={() => setClearOpen(true)}>
                    清空
                  </Button>
                </Row>
              </div>
            </div>
          )}
          {group === "关于素笺" && (
            <div className="sj-about">
              <span className="sj-about__mark" aria-hidden>
                <Icon name="feather" size={44} />
              </span>
              <div className="sj-about__text">
                <h3>素笺</h3>
                <p>一日一笺，落笔成书。</p>
                <span className="sj-about__meta">PureNote · v0.1.0</span>
              </div>
            </div>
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
            <p className="sj-note">任一步失败都会整体回滚，不会覆盖已有日记。</p>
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
            <p className="sj-note">确认后才合并；失败整体回滚，不会覆盖已有日记。</p>
          </div>
        </Dialog>
      )}

      <Dialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="清空所有数据？"
        description="全部日记会移入回收站，30 天内可恢复，超期后永久删除。"
        footer={
          <>
            <Button onClick={() => setClearOpen(false)}>取消</Button>
            <Button variant="destructive" loading={clearing} onClick={doClearData}>
              仍然清空
            </Button>
          </>
        }
      />

      <Dialog
        open={pruneAllOpen}
        onClose={() => setPruneAllOpen(false)}
        title="清空云端备份？"
        description="将删除当前备份文件夹内本应用上传的全部备份邮件，不可恢复。只想保留最新一份时，请用「清理旧备份」。"
        footer={
          <>
            <Button onClick={() => setPruneAllOpen(false)}>取消</Button>
            <Button variant="destructive" loading={pruneAllBusy} onClick={doPruneAll}>
              仍然清空
            </Button>
          </>
        }
      />

      <Dialog
        open={cloudImportOpen}
        onClose={() => setCloudImportOpen(false)}
        title="从云端导入备份"
        description="选择要导入的云端快照；加密快照需输入口令，导入前会先预览差异。"
        footer={<Button onClick={() => setCloudImportOpen(false)}>关闭</Button>}
      >
        {remoteSnaps === undefined ? (
          <p className="sj-note">正在读取云端快照…</p>
        ) : remoteSnaps.length === 0 ? (
          <p className="sj-note">
            云端暂无备份。请核对「备份文件夹 / 邮箱地址」是否与上传时完全一致（重装后可能已重置）。
          </p>
        ) : (
          <div className="sj-cloud-list">
            {remoteSnaps.map((rs) => (
              <div className="sj-cloud-row" key={rs.snapshotId}>
                <span className="sj-cloud-meta">
                  {rs.dateMs ? new Date(rs.dateMs).toLocaleString() : "（未知时间）"} ·{" "}
                  {(rs.bundleLen / 1024 / 1024).toFixed(1)} MB · {rs.have}/{rs.total} 片
                  {rs.complete ? "" : "（不完整）"}
                </span>
                <span className="sj-cloud-acts">
                  <Button
                    disabled={cloudRestoreBusy || !rs.complete}
                    onClick={() => {
                      setCloudImportOpen(false);
                      void restoreFromCloud(rs.snapshotId);
                    }}
                  >
                    导入
                  </Button>
                </span>
              </div>
            ))}
          </div>
        )}
      </Dialog>

      <Dialog
        open={pwModal.open}
        onClose={() => closePwModal(null)}
        title={
          pwModal.purpose === "set"
            ? "设置备份口令"
            : pwModal.purpose === "change"
              ? "修改备份口令"
              : "输入备份口令"
        }
        description={
          pwModal.purpose === "once"
            ? "此口令仅在本次操作中生效，关闭弹窗即销毁。"
            : "口令将保存到系统安全凭证（Windows 凭据管理器），后续自动使用。"
        }
        footer={
          <>
            <Button onClick={() => closePwModal(null)}>取消</Button>
            <Button variant="primary" loading={pwBusy} onClick={confirmPwModal}>
              {pwModal.purpose === "once" ? "确认" : "保存口令"}
            </Button>
          </>
        }
      >
        <div className="sj-pw-field">
          <TextInput
            type="password"
            value={pwInput}
            onChange={(e) => setPwInput(e.currentTarget.value)}
            placeholder={pwModal.purpose === "once" ? "该备份对应的口令" : "设置一个强口令"}
            autoComplete="new-password"
            aria-label="备份口令"
          />
        </div>
        {(pwModal.purpose === "set" || pwModal.purpose === "change") && (
          <div className="sj-pw-field">
            <TextInput
              type="password"
              value={pwInput2}
              onChange={(e) => setPwInput2(e.currentTarget.value)}
              placeholder="再次输入口令"
              autoComplete="new-password"
              aria-label="确认备份口令"
            />
          </div>
        )}
        <p className="sj-danger">
          <Icon name="alert-bell" size={15} className="sj-ic" />{" "}
          系统不存储明文口令，一旦遗忘无法找回数据。请务必牢记或自行做好记录。
        </p>
      </Dialog>

      <Dialog
        open={cloudFullOpen}
        onClose={() => setCloudFullOpen(false)}
        title="全量上传？"
        description="将先清空当前云端备份（删除远端全部快照与对象），再把本地完整数据重新上传一遍。用于修复增量上传不完整的情况，耗时可能较长。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCloudFullOpen(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setCloudFullOpen(false);
                void doCloudBackup(true);
              }}
            >
              全量上传
            </Button>
          </>
        }
      />

      <Dialog
        open={fullRestoreSnap !== null}
        onClose={() => setFullRestoreSnap(null)}
        title="全量备份（读取云端覆盖本地）？"
        description={
          fullRestoreSnap
            ? `将删除本机全部日记数据，改为完全使用 ${fullRestoreSnap.dateMs ? new Date(fullRestoreSnap.dateMs).toLocaleString() : "该"} 的云端备份。此操作不可撤销，请确认已在别处保存重要数据。`
            : ""
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setFullRestoreSnap(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const s = fullRestoreSnap;
                setFullRestoreSnap(null);
                if (s) void fullRestoreFromCloud(s.snapshotId);
              }}
            >
              全量还原
            </Button>
          </>
        }
      />

      {cloudRestoreBusy && (
        <div className="sj-busy-mask" role="status" aria-live="polite">
          <div className="sj-busy-card">
            <div className="sj-busy-spinner" />
            <div className="sj-busy-text">正在从云端下载并解析备份…</div>
            <div className="sj-busy-sub">数据较大时可能需要一会儿，请稍候</div>
          </div>
        </div>
      )}
    </section>
  );
}

function Row({
  label,
  hint,
  top,
  wide,
  children,
}: {
  label: string;
  hint?: string;
  top?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={"sj-set-row" + (top ? " sj-set-row--top" : "")}>
      <div className="sj-set-row__main">
        <span className="sj-set-row__label">{label}</span>
        {hint ? <small className="sj-set-row__hint">{hint}</small> : null}
      </div>
      <div className={"sj-set-row__control" + (wide ? " sj-set-row__control--wide" : "")}>
        {children}
      </div>
    </div>
  );
}
