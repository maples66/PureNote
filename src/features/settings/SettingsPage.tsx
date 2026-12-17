import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Dialog, Icon, SelectInput, TextInput, Toggle, useToast } from "../../components";
import { InkWash } from "../../components/AppShell";
import {
  appLockDisable,
  appLockSet,
  appLockStatus,
  backupTestConnection,
  clearBackupPassword,
  clearData,
  cloudBackup,
  cloudDelete,
  cloudFetch,
  cloudFullRestore,
  cloudList,
  cloudPruneAll,
  createBackup,
  dataDirs,
  exportBundle,
  getBackupConfig,
  getBackupPasswordStatus,
  importBundle,
  isTauri,
  lastBackup,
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
  setBackupAuth,
} from "../../ipc/client";
import { setSettings, useSettings, type UserSettings } from "../../settings/store";
import type {
  AppLockStatusDTO,
  BackupConfigDTO,
  DataDirsDTO,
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

const GROUPS = [
  { id: "appearance", label: "通用设置", icon: "pen-line" },
  { id: "categories", label: "分类管理", icon: "bookmark" },
  { id: "backup", label: "备份与恢复", icon: "cloud" },
  { id: "privacy", label: "隐私与安全", icon: "shield-check" },
  { id: "data", label: "数据管理", icon: "storage-box" },
  { id: "about", label: "关于素笺", icon: "feather" },
] as const;

type GroupId = (typeof GROUPS)[number]["id"];

/** 设置中心：左侧品牌与分组导航 + 右侧平铺设置内容。 */
export default function SettingsPage({ themeMode, onThemeMode, onBack }: PageProps) {
  const toast = useToast();
  const s = useSettings();
  const [group, setGroup] = useState<GroupId>("appearance");
  // 备份方式：默认加密（本地与云端共用同一套加密体系）。
  const [encrypt, setEncrypt] = useState(true);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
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
  const [lastBk, setLastBk] = useState<LastBackupDTO | null | undefined>(undefined);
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
  // 云端连接设置是否有未保存改动、以及最近一次测试连接结果（null 未测试）。
  const [cloudDirty, setCloudDirty] = useState(false);
  const [cloudConn, setCloudConn] = useState<"ok" | "fail" | null>(null);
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
  // 云端备份操作必须先在当前会话内保存配置并测试连接成功。
  const cloudReady = cloudConn === "ok" && !cloudDirty && netOn;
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
        setCloudDirty(false);
        setCloudConn(null);
        setAuthInput("");
      })
      .catch(() => setCloudCfg(null));
    getBackupPasswordStatus()
      .then(setHasPw)
      .catch(() => setHasPw(false));
  };

  const patchCloud = (patch: Partial<BackupConfigDTO>) => {
    setCloudCfg((c) => (c ? { ...c, ...patch } : c));
    setCloudDirty(true);
    setCloudConn(null);
  };

  // 启用开关即时持久化：关闭后配置区折叠，无法再点击保存。
  const toggleCloudEnabled = async (v: boolean) => {
    if (!cloudCfg) return;
    const next: BackupConfigDTO = {
      ...cloudCfg,
      enabled: v,
      ...(v ? { provider: "imap" as const } : {}),
    };
    setCloudCfg(next);
    setCloudDirty(false);
    setCloudConn(null);
    setCloudBusy(true);
    try {
      await saveBackupConfig(next);
    } catch (e) {
      toast(`保存失败：${normalizeError(e).message}`, "error");
      refreshCloud();
    } finally {
      setCloudBusy(false);
    }
  };

  // 邮箱、文件夹、授权码共用同一个保存按钮：保存成功后才允许测试连接。
  const saveCloud = async () => {
    if (!cloudCfg) return;
    if (!cloudCfg.email.trim()) {
      toast("请填写邮箱账号", "error");
      return;
    }
    if (!cloudCfg.folder.trim()) {
      toast("请填写云端备份文件夹名称", "error");
      return;
    }
    setCloudBusy(true);
    try {
      await saveBackupConfig(cloudCfg);
      const code = authInput.trim();
      if (code) await setBackupAuth(code);
      setAuthInput("");
      setCloudDirty(false);
      setCloudConn(null);
      toast(code ? "邮箱备份设置与授权码已保存" : "邮箱备份设置已保存", "success");
      refreshCloud();
    } catch (e) {
      toast(`保存失败：${normalizeError(e).message}`, "error");
    } finally {
      setCloudBusy(false);
    }
  };

  const testConn = async () => {
    if (cloudDirty || !cloudHasAuth) return;
    setCloudBusy(true);
    try {
      await backupTestConnection();
      setCloudConn("ok");
      toast("连接成功：已登录并打开备份文件夹", "success");
      refreshRemote();
    } catch (e) {
      setCloudConn("fail");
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
            ? `已全量重传：${r.uploaded} 个数据块（共 ${r.parts} 封邮件 · ${(r.bytes / 1024 / 1024).toFixed(1)} MB）`
            : `已上传：新增 ${r.uploaded} 个数据块、跳过 ${r.skipped} 个未变块（共 ${r.parts} 封邮件 · ${(r.bytes / 1024 / 1024).toFixed(1)} MB）`,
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

  // 打开相关分组时拉取真实状态（应用锁、数据目录、备份信息）。
  useEffect(() => {
    if (group === "privacy") refreshLock();
    if (group === "data") refreshDirs();
    if (group === "backup") {
      refreshBackupInfo();
      refreshCloud();
    }
  }, [group]);

  return (
    <>
    <section className="sj-set-layout">
      <aside className="sj-set-side">
        {onBack && (
          <div className="sj-set-side__top">
            <button
              type="button"
              className="sj-set-back"
              onClick={onBack}
              aria-label="返回主界面"
              title="返回主界面"
            >
              <Icon name="chevron-left" size={18} />
            </button>
          </div>
        )}
        <nav className="sj-set-nav" aria-label="设置分组">
          {GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              className={g.id === group ? "active" : ""}
              aria-current={g.id === group ? "true" : undefined}
              onClick={() => setGroup(g.id)}
            >
              <Icon name={g.icon} size={18} />
              <span>{g.label}</span>
            </button>
          ))}
        </nav>
        <InkWash className="sj-set-ink" />
      </aside>

      <div className="sj-set-main">
        <div className="sj-set-inner">
          {group === "appearance" && (
            <>
              <SetSection title="外观">
                <Row label="主题">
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
                <Row label="导航栏模式">
                  <div className="sj-seg" role="radiogroup" aria-label="导航栏模式">
                    <button
                      type="button"
                      className={"sj-seg__btn" + (s.navMode === "sidebar" ? " is-active" : "")}
                      aria-pressed={s.navMode === "sidebar"}
                      onClick={() => set({ navMode: "sidebar" })}
                    >
                      侧边栏
                    </button>
                    <button
                      type="button"
                      className={"sj-seg__btn" + (s.navMode === "capsule" ? " is-active" : "")}
                      aria-pressed={s.navMode === "capsule"}
                      onClick={() => set({ navMode: "capsule" })}
                    >
                      悬浮胶囊
                    </button>
                  </div>
                </Row>
                <Row label="纸张质感" hint="极轻微纸纹，不影响阅读。">
                  <Toggle
                    checked={s.paperTexture}
                    onChange={(v) => set({ paperTexture: v })}
                    label="纸张质感"
                  />
                </Row>
                <Row label="顶部天气" hint="获取天气需要联网。">
                  <Toggle
                    checked={s.weatherEnabled}
                    onChange={(v) => set({ weatherEnabled: v })}
                    label="顶部天气"
                    disabled={!netOn}
                  />
                </Row>
                {s.weatherEnabled && (
                  <Row label="天气城市">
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
              </SetSection>

              <SetSection title="正文">
                <Row label="正文字体">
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
                <Row label="正文大小">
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
              </SetSection>

              <SetSection title="书写">
                <Row label="显示每日题记">
                  <Toggle
                    checked={s.epigraph}
                    onChange={(v) => set({ epigraph: v })}
                    label="显示每日题记"
                  />
                </Row>
                <Row label="行距">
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
              </SetSection>
            </>
          )}

          {group === "categories" && (
            <>
              <CategoriesPanel />
              <MemoCategoriesPanel />
            </>
          )}
          {group === "backup" && (
            <>
              <SetSection title="备份加密">
                <Row label="加密备份" hint="本地与云端备份统一加密，口令由你保管。">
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
                      <Row label="备份口令">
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
                      <div className="sj-set-row sj-set-row--hintonly">
                        <p className="sj-warn">
                          每次备份或恢复时均需临时输入口令。系统绝不保存，用完即毁。
                        </p>
                      </div>
                    )}
                    <div className="sj-set-row sj-set-row--hintonly">
                      <p className="sj-danger">
                        <Icon name="alert-bell" size={15} className="sj-ic" />{" "}
                        口令不存储、无法找回；请务必牢记。
                      </p>
                    </div>
                  </>
                )}
              </SetSection>

              <SetSection title="本地备份">
                {encrypt ? (
                  <>
                    <Row label="将数据保存到本地">
                      <Button variant="primary" loading={creating} onClick={doCreateBackup}>
                        立即备份
                      </Button>
                    </Row>
                    <Row label="从本地读取备份">
                      <Button onClick={startRestore}>恢复备份</Button>
                    </Row>
                    <Row label="最近一次备份" top wide>
                      {lastBk === undefined ? (
                        <span className="sj-note">读取中…</span>
                      ) : lastBk ? (
                        <span className="sj-bk-last">
                          <span className="sj-bk-last__meta">
                            <span>
                              {new Date(lastBk.atMs).toLocaleString()}（加密）· {lastBk.entries}{" "}
                              篇
                            </span>
                            <span className="sj-bk-last__file">
                              {lastBk.path.split(/[\\/]/).pop()}
                            </span>
                          </span>
                          <Button variant="secondary" onClick={doRevealBackup}>
                            <Icon name="open-folder" size={16} className="sj-ic" /> 打开所在文件夹
                          </Button>
                        </span>
                      ) : (
                        <span className="sj-note">尚无备份</span>
                      )}
                    </Row>
                  </>
                ) : (
                  <>
                    <Row label="将数据保存到本地">
                      <Button variant="primary" loading={bundleBusy} onClick={doExportBundle}>
                        导出备份
                      </Button>
                    </Row>
                    <Row label="从本地读取备份">
                      <Button disabled={bundleBusy} onClick={startImport}>
                        恢复备份
                      </Button>
                    </Row>
                  </>
                )}
              </SetSection>

              <SetSection title="云端备份">
                {cloudCfg ? (
                  <>
                    <Row label="启用云端备份" hint="默认关闭；开启后才会联网。">
                      <Toggle
                        checked={cloudCfg.enabled}
                        onChange={(v) => void toggleCloudEnabled(v)}
                        label="启用云端备份"
                        disabled={!netOn || cloudBusy}
                      />
                    </Row>
                    {!netOn && <div className="sj-set-row sj-set-row--hintonly">{netHint}</div>}
                    {cloudCfg.enabled && (
                      <>
                        <Row label="邮箱账号" top>
                          <TextInput
                            className="sj-cloud-input"
                            value={cloudCfg.email}
                            onChange={(e) => patchCloud({ email: e.currentTarget.value })}
                            placeholder="you@qq.com"
                            aria-label="邮箱地址"
                          />
                        </Row>
                        <Row label="云端备份文件夹名称">
                          <TextInput
                            className="sj-cloud-input"
                            value={cloudCfg.folder}
                            onChange={(e) => patchCloud({ folder: e.currentTarget.value })}
                            aria-label="云端备份文件夹名称"
                          />
                        </Row>
                        <Row label="授权码" top>
                          <TextInput
                            className="sj-cloud-input"
                            type="password"
                            value={authInput}
                            onChange={(e) => {
                              setAuthInput(e.currentTarget.value);
                              setCloudDirty(true);
                              setCloudConn(null);
                            }}
                            placeholder={
                              cloudHasAuth ? "已保存（输入以修改）" : "IMAP/SMTP 授权码"
                            }
                            autoComplete="new-password"
                            aria-label="授权码"
                          />
                        </Row>
                        <Row label="保存与连接" top>
                          <span className="sj-ctl">
                            <Button
                              variant="primary"
                              loading={cloudBusy}
                              disabled={!netOn}
                              onClick={() => void saveCloud()}
                            >
                              保存
                            </Button>
                            <Button
                              variant="secondary"
                              className={
                                "sj-conn-btn" +
                                (cloudConn === "ok"
                                  ? " is-ok"
                                  : cloudConn === "fail"
                                    ? " is-fail"
                                    : "")
                              }
                              disabled={cloudBusy || !netOn || cloudDirty || !cloudHasAuth}
                              onClick={testConn}
                            >
                              {cloudConn === "ok" ? (
                                <Icon name="check" size={16} className="sj-ic" />
                              ) : cloudConn === "fail" ? (
                                <Icon name="x" size={16} className="sj-ic" />
                              ) : (
                                <Icon name="plug" size={16} className="sj-ic" />
                              )}
                              测试连接
                            </Button>
                          </span>
                        </Row>
                        <Row
                          label="云端备份操作"
                          hint={cloudReady ? undefined : "保存并测试连接成功后可操作。"}
                          top
                        >
                          <span className="sj-ctl">
                            <Button
                              variant="primary"
                              loading={cloudBusy}
                              disabled={!cloudReady}
                              onClick={() => void doCloudBackup()}
                            >
                              立即备份
                            </Button>
                            <Button
                              variant="secondary"
                              disabled={!cloudReady || cloudBusy}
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
                                : `上传中 ${cloudProgress.done}/${cloudProgress.total} 项（数据块与清单）`}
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
                        <Row label="云端备份列表" hint="列出邮箱中的备份，可恢复或删除。" top>
                          <span className="sj-ctl">
                            <Button disabled={!cloudReady || cloudBusy} onClick={refreshRemote}>
                              <Icon name="refresh" size={16} className="sj-ic" /> 刷新列表
                            </Button>
                            <Button
                              variant="destructive"
                              disabled={!cloudReady || cloudBusy}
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
                                      {rs.dateMs
                                        ? new Date(rs.dateMs).toLocaleString()
                                        : "（未知时间）"}
                                    </td>
                                    <td>{(rs.bundleLen / 1024 / 1024).toFixed(1)} MB</td>
                                    <td>
                                      {rs.complete ? "完整" : `${rs.have}/${rs.total} 块（不完整）`}
                                    </td>
                                    <td>
                                      <span className="sj-cloud-acts">
                                        <Button
                                          variant="secondary"
                                          disabled={
                                            cloudRestoreBusy || !rs.complete || !cloudReady
                                          }
                                          onClick={() => restoreFromCloud(rs.snapshotId)}
                                        >
                                          从备份恢复
                                        </Button>
                                        <Button
                                          variant="primary"
                                          disabled={
                                            cloudRestoreBusy || !rs.complete || !cloudReady
                                          }
                                          onClick={() => setFullRestoreSnap(rs)}
                                        >
                                          覆盖恢复
                                        </Button>
                                        <Button
                                          variant="destructive"
                                          disabled={cloudBusy || !cloudReady}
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
                      </>
                    )}
                  </>
                ) : (
                  <p className="sj-note">云端备份需在桌面应用内配置。</p>
                )}
              </SetSection>
            </>
          )}
          {group === "privacy" && (
            <>
              <SetSection title="联网">
                <Row
                  label="允许联网"
                  hint="关闭后，天气、云端备份等需要联网的功能将全部禁用。"
                >
                  <Toggle
                    checked={netOn}
                    onChange={(v) => set({ networkEnabled: v })}
                    label="允许联网"
                  />
                </Row>
              </SetSection>
              <SetSection title="应用锁">
                {lockOn === null ? (
                  <p className="sj-note">正在读取应用锁状态…</p>
                ) : lockOn ? (
                  <>
                    <Row label="应用锁" hint="当前已开启。">
                      <span className="sj-cat-has">已开启</span>
                    </Row>
                    <Row label="关闭应用锁" hint="输入当前 PIN 以关闭。" top>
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
                          关闭应用锁
                        </Button>
                      </div>
                    </Row>
                  </>
                ) : (
                  <>
                    <Row label="开启应用锁" hint="设置 4–8 位数字 PIN；口令无法找回，请牢记。">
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
              </SetSection>
            </>
          )}
          {group === "data" && (
            <>
              <SetSection title="数据">
                <Row label="数据目录" hint="日记数据库与媒体保存在本机此目录。" top wide>
                  <div className="sj-datadir">
                    <span className="sj-datadir__path">{dirs?.dataDir ?? "读取中…"}</span>
                    <Button onClick={doOpenDir}>打开目录</Button>
                  </div>
                </Row>
              </SetSection>
              <SetSection title="危险操作">
                <Row label="清空所有数据" hint="先移入回收站，30 天后永久删除。">
                  <Button variant="destructive" onClick={() => setClearOpen(true)}>
                    清空
                  </Button>
                </Row>
              </SetSection>
            </>
          )}
          {group === "about" && (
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
      </section>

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
        description="将删除当前云端备份文件夹内本应用上传的全部备份邮件，不可恢复。"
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
        description="将先清空当前云端备份（删除远端全部快照与数据块），再把本地完整数据重新上传一遍。耗时可能较长。"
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
        title="覆盖恢复（清空本地后用云端备份替换）？"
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
              覆盖恢复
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
    </>
  );
}

function SetSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="sj-set-group">
      <div className="sj-set-card__label">{title}</div>
      <div className="sj-set-card">{children}</div>
    </div>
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
