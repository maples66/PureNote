/**
 * IPC 客户端封装：把 Tauri `invoke` 收敛成带类型的调用，并把后端错误
 * 归一化为 {@link IPCError}。组件层只与本模块打交道，不直接 import Tauri API。
 */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { COMMANDS, isErrorCode } from "./types";
import {
  demoBackupConfigView,
  demoCalendarMonth,
  demoCalendarRange,
  demoCreateMemo,
  demoDeleteMemo,
  demoGetEntryByDate,
  demoListConflicts,
  demoListMemos,
  demoListTrash,
  demoMemoCategories,
  demoMonthStats,
  demoPurgeMemo,
  demoRemoveTrash,
  demoRestoreMemo,
  demoSaveMemo,
  demoSearchEntries,
  demoSetMemoDone,
  demoTimelinePage,
  demoTodayCategoryCounts,
} from "./demo";
import type {
  AppLockStatusDTO,
  BackupConfigDTO,
  BackupConfigViewDTO,
  BackupSummaryDTO,
  CalendarDayDTO,
  MonthStatsDTO,
  CloudBundleDTO,
  CategoryCountDTO,
  CategoryDTO,
  DataDirsDTO,
  DiagnosticsBundle,
  EntryDTO,
  ExportSummaryDTO,
  ImportPreviewDTO,
  ImportResultDTO,
  ImportStrategy,
  IPCError,
  LastBackupDTO,
  MediaAssetDTO,
  MemoCategoryDTO,
  MemoDTO,
  PingResponse,
  RemoteSnapshotDTO,
  RestorePreviewDTO,
  SaveEntryInput,
  SaveMemoInputDTO,
  SearchFilterDTO,
  SearchResultDTO,
  TimelineEntryDTO,
  TransmitReportDTO,
} from "./types";

/** 是否运行在 Tauri 宿主内。纯浏览器（如 Vite dev / 单测）下为 false。 */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * 把 invoke 抛出的未知值归一化为 IPCError。
 * - 形如 `{ code, message }` 的后端错误 → 直接采用
 * - 字符串 / 其它 → 归为 INTERNAL，保留原始值
 */
export function normalizeError(thrown: unknown): IPCError {
  if (
    typeof thrown === "object" &&
    thrown !== null &&
    "code" in thrown &&
    isErrorCode((thrown as { code: unknown }).code)
  ) {
    const { code, message } = thrown as { code: IPCError["code"]; message?: unknown };
    return {
      code,
      message: typeof message === "string" ? message : "",
      cause: thrown,
    };
  }
  return {
    code: "INTERNAL",
    message: typeof thrown === "string" ? thrown : "发生未知错误。",
    cause: thrown,
  };
}

/** 统一的命令调用入口，错误始终抛 {@link IPCError}。 */
export async function callCommand<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (thrown) {
    throw normalizeError(thrown);
  }
}

/** 连通性探针。 */
export function ping(): Promise<PingResponse> {
  return callCommand<PingResponse>(COMMANDS.ping);
}

/** 错误通道示例（后端为桩实现）。 */
export function demoNotFound(entryId: string): Promise<void> {
  return callCommand<void>(COMMANDS.demoNotFound, { entryId });
}

/** 收集诊断包（脱敏后的运行环境元信息）。 */
export function collectDiagnostics(): Promise<DiagnosticsBundle> {
  return callCommand<DiagnosticsBundle>(COMMANDS.collectDiagnostics);
}

/** 生成不含用户内容的诊断文件名：purenote-diagnostics-<platform>-<时间戳>.json */
export function diagnosticsFileName(bundle: DiagnosticsBundle, now = new Date()): string {
  const ts = now.toISOString().replace(/[:.]/g, "-");
  return `purenote-diagnostics-${bundle.platform}-${ts}.json`;
}

/** 触发浏览器/WebView 本地下载。 */
export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------- 领域：分类 / 条目 / 草稿 ----------

export function listCategories(): Promise<CategoryDTO[]> {
  return callCommand<CategoryDTO[]>(COMMANDS.listCategories);
}

export function addCategory(label: string, color: string, icon: string): Promise<CategoryDTO> {
  return callCommand<CategoryDTO>(COMMANDS.addCategory, { label, color, icon });
}

export function deleteCategory(source: string, target: string): Promise<number> {
  return callCommand<number>(COMMANDS.deleteCategory, { source, target });
}

export function updateCategoryColor(key: string, color: string): Promise<CategoryDTO> {
  return callCommand<CategoryDTO>(COMMANDS.updateCategoryColor, { key, color });
}

export function setCategoryHidden(key: string, hidden: boolean): Promise<CategoryDTO> {
  return callCommand<CategoryDTO>(COMMANDS.setCategoryHidden, { key, hidden });
}

export function getTodayEntry(categoryKey: string): Promise<EntryDTO> {
  return callCommand<EntryDTO>(COMMANDS.getTodayEntry, { category: categoryKey });
}

export function getOrCreateEntry(date: string, categoryKey: string): Promise<EntryDTO> {
  return callCommand<EntryDTO>(COMMANDS.getOrCreateEntry, { date, category: categoryKey });
}

export function getEntryByDate(date: string, categoryKey: string): Promise<EntryDTO | null> {
  if (!isTauri()) return Promise.resolve(demoGetEntryByDate(date, categoryKey));
  return callCommand<EntryDTO | null>(COMMANDS.getEntryByDate, { date, category: categoryKey });
}

export function saveEntry(input: SaveEntryInput): Promise<EntryDTO> {
  return callCommand<EntryDTO>(COMMANDS.saveEntry, { input });
}

export function saveDraft(
  key: string,
  bodyJson: string,
  baseRevision: number | null,
): Promise<void> {
  return callCommand<void>(COMMANDS.saveDraft, { key, bodyJson, baseRevision });
}

export function loadDraft(key: string): Promise<[string, number | null] | null> {
  return callCommand<[string, number | null] | null>(COMMANDS.loadDraft, { key });
}

export function clearDraft(key: string): Promise<void> {
  return callCommand<void>(COMMANDS.clearDraft, { key });
}

// ---------- M2：搜索 / 日历 / 时光轴 / 冲突副本 ----------

export function searchEntries(
  query: string,
  filter?: SearchFilterDTO,
  offset = 0,
  limit = 50,
): Promise<SearchResultDTO> {
  if (!isTauri()) return Promise.resolve(demoSearchEntries(query, filter, offset, limit));
  return callCommand<SearchResultDTO>(COMMANDS.searchEntries, {
    query,
    filter: filter ?? null,
    offset,
    limit,
  });
}

export function calendarMonth(year: number, month: number): Promise<CalendarDayDTO[]> {
  if (!isTauri()) return Promise.resolve(demoCalendarMonth(year, month));
  return callCommand<CalendarDayDTO[]>(COMMANDS.calendarMonth, { year, month });
}

/** 按日期区间取数（周/日视图）。 */
export function calendarRange(start: string, end: string): Promise<CalendarDayDTO[]> {
  if (!isTauri()) return Promise.resolve(demoCalendarRange(start, end));
  return callCommand<CalendarDayDTO[]>(COMMANDS.calendarRange, { start, end });
}

/** 某月写作统计（篇数 / 字数）。 */
export function monthStats(year: number, month: number): Promise<MonthStatsDTO> {
  if (!isTauri()) return Promise.resolve(demoMonthStats(year, month));
  return callCommand<MonthStatsDTO>(COMMANDS.monthStats, { year, month });
}

export interface TimelineCursor {
  entryDate: string;
  createdAt: number;
  id: string;
}

export function timelinePage(
  cursor?: TimelineCursor | null,
  limit = 50,
): Promise<TimelineEntryDTO[]> {
  if (!isTauri()) return Promise.resolve(demoTimelinePage(cursor?.entryDate ?? null, limit));
  return callCommand<TimelineEntryDTO[]>(COMMANDS.timelinePage, {
    beforeDate: cursor?.entryDate ?? null,
    beforeCreatedAt: cursor?.createdAt ?? null,
    beforeId: cursor?.id ?? null,
    limit,
  });
}

export function appendConflictCopy(date: string, categoryKey: string): Promise<EntryDTO> {
  return callCommand<EntryDTO>(COMMANDS.appendConflictCopy, { date, category: categoryKey });
}

export function todayCategoryCounts(date: string): Promise<CategoryCountDTO[]> {
  if (!isTauri()) return Promise.resolve(demoTodayCategoryCounts(date));
  return callCommand<CategoryCountDTO[]>(COMMANDS.todayCategoryCounts, { date });
}

export function softDelete(id: string): Promise<void> {
  return callCommand<void>(COMMANDS.softDelete, { id });
}

export function listTrash(): Promise<EntryDTO[]> {
  if (!isTauri()) return Promise.resolve(demoListTrash());
  return callCommand<EntryDTO[]>(COMMANDS.listTrash);
}

export function restoreEntry(id: string): Promise<EntryDTO> {
  if (!isTauri()) {
    demoRemoveTrash(id);
    return Promise.resolve({} as EntryDTO);
  }
  return callCommand<EntryDTO>(COMMANDS.restoreEntry, { id });
}

// ---------- M3：媒体 ----------

/** 打开原生文件选择框，返回所选路径（M0-01 spike）。 */
export function pickMediaFile(): Promise<string | null> {
  return callCommand<string | null>(COMMANDS.pickMediaFile);
}

/** 按媒体类型（image|audio|video）弹出对应过滤的文件选择框；取消返回 null。 */
export function pickMediaFileByKind(kind: "image" | "audio" | "video"): Promise<string | null> {
  return callCommand<string | null>(COMMANDS.pickMediaFileByKind, { kind });
}

/** 导入音频/视频文件（内容寻址、去重、原样存储）；image 复用处理管线。 */
export function importMediaFile(
  path: string,
  kind: "image" | "audio" | "video",
): Promise<MediaAssetDTO> {
  return callCommand<MediaAssetDTO>(COMMANDS.importMediaFile, { path, kind });
}

/** 导入图片：内容寻址、去重、方向/EXIF 处理、缩放。返回 mediaId 资源。 */
export function importImage(path: string): Promise<MediaAssetDTO> {
  return callCommand<MediaAssetDTO>(COMMANDS.importImage, { path });
}

/** 从字节导入图片（拖拽/剪贴板粘贴）。 */
export function importImageBytes(bytes: number[]): Promise<MediaAssetDTO> {
  return callCommand<MediaAssetDTO>(COMMANDS.importImageBytes, { bytes });
}

/** 按字节导入音频/视频（拖拽/粘贴）；图片仍走 importImageBytes。 */
export function importMediaBytes(
  kind: "audio" | "video",
  name: string,
  bytes: number[],
): Promise<MediaAssetDTO> {
  return callCommand<MediaAssetDTO>(COMMANDS.importMediaBytes, { kind, name, bytes });
}

export function getMedia(id: string): Promise<MediaAssetDTO> {
  return callCommand<MediaAssetDTO>(COMMANDS.getMedia, { id });
}

/** 读取媒体原始字节（移动端把视频/音频转 blob 播放用）。 */
export function readMediaBytes(id: string): Promise<ArrayBuffer> {
  return callCommand<ArrayBuffer>(COMMANDS.readMediaBytes, { id });
}

/** 按媒体目录内绝对路径读取原始字节（视频首帧封面转 blob 用）。 */
export function readMediaBytesAt(path: string): Promise<ArrayBuffer> {
  return callCommand<ArrayBuffer>(COMMANDS.readMediaBytesAt, { path });
}

export function deleteMedia(id: string): Promise<void> {
  return callCommand<void>(COMMANDS.deleteMedia, { id });
}

export function restoreMedia(id: string): Promise<void> {
  return callCommand<void>(COMMANDS.restoreMedia, { id });
}

export function linkMedia(entryId: string, mediaId: string): Promise<void> {
  return callCommand<void>(COMMANDS.linkMedia, { entryId, mediaId });
}

export function gcMedia(): Promise<number> {
  return callCommand<number>(COMMANDS.gcMedia);
}

// ---------- M3 §5.7：数据导入导出 ----------

/** 弹出「另存为」选择 `.sujian` 导出路径；取消返回 null。 */
export function pickExportPath(defaultName: string): Promise<string | null> {
  return callCommand<string | null>(COMMANDS.pickExportPath, { defaultName });
}

/** 弹出「打开」选择待导入的 `.sujian` 路径；取消返回 null。 */
export function pickImportPath(): Promise<string | null> {
  return callCommand<string | null>(COMMANDS.pickImportPath);
}

/** 导出全量数据到指定路径。 */
export function exportBundle(path: string): Promise<ExportSummaryDTO> {
  return callCommand<ExportSummaryDTO>(COMMANDS.exportBundle, { path });
}

/** 预览导入包（校验 + 冲突/去重统计），不落库。 */
export function previewImportBundle(path: string): Promise<ImportPreviewDTO> {
  return callCommand<ImportPreviewDTO>(COMMANDS.previewImportBundle, { path });
}

/** 按策略执行导入：`skip` 跳过同槽冲突，`conflict` 保留为可见副本。 */
export function importBundle(path: string, strategy: ImportStrategy): Promise<ImportResultDTO> {
  return callCommand<ImportResultDTO>(COMMANDS.importBundle, { path, strategy });
}

/** 单篇导出为 Markdown / TXT 到指定路径。`format`：`"md"` | `"txt"`。 */
export function exportEntryDocument(
  entryId: string,
  path: string,
  format: "md" | "txt",
): Promise<void> {
  return callCommand<void>(COMMANDS.exportEntryDocument, { entryId, path, format });
}

// ---------- M4 §5.8：加密备份 ----------

/** 用备份口令生成 `.sujianx`（弹保存框）。取消返回 null。 */
export function createBackup(password: string): Promise<BackupSummaryDTO | null> {
  return callCommand<BackupSummaryDTO | null>(COMMANDS.createBackup, { password });
}

/** 弹打开框选择 `.sujianx`；取消返回 null。 */
export function pickRestorePath(): Promise<string | null> {
  return callCommand<string | null>(COMMANDS.pickRestorePath);
}

/** 解密并 staging 预览（不落库）。口令错误 / 篡改在此步失败。 */
export function previewRestore(path: string, password: string): Promise<RestorePreviewDTO> {
  return callCommand<RestorePreviewDTO>(COMMANDS.previewRestore, { path, password });
}

/** 确认合并恢复（复用导入冲突策略 + 单事务回滚）。 */
export function restoreBackup(
  path: string,
  password: string,
  strategy: ImportStrategy,
): Promise<ImportResultDTO> {
  return callCommand<ImportResultDTO>(COMMANDS.restoreBackup, { path, password, strategy });
}

// ---------- M4 §5.8：邮箱云备份 ----------

/** 读取邮箱备份配置 + 是否已存授权码。 */
export function getBackupConfig(): Promise<BackupConfigViewDTO> {
  if (!isTauri()) return Promise.resolve(demoBackupConfigView());
  return callCommand<BackupConfigViewDTO>(COMMANDS.getBackupConfig);
}

/** 保存邮箱备份配置（不含授权码）。 */
export function saveBackupConfig(config: BackupConfigDTO): Promise<void> {
  return callCommand<void>(COMMANDS.saveBackupConfig, { config });
}

/** 保存 IMAP/SMTP 授权码到系统凭据管理器（不入配置/日志）。 */
export function setBackupAuth(code: string): Promise<void> {
  return callCommand<void>(COMMANDS.setBackupAuth, { code });
}

/** 清除已存授权码。 */
export function clearBackupAuth(): Promise<void> {
  return callCommand<void>(COMMANDS.clearBackupAuth);
}

/** 连接自检：登录 + 打开/创建备份文件夹。 */
export function backupTestConnection(): Promise<void> {
  return callCommand<void>(COMMANDS.backupTestConnection);
}

/** 立即云备份：按 encrypt 生成密文/明文包 → CDC 分块 → 只上传云端缺失数据块与清单（后台线程）。加密时口令为空则后端拒绝。 */
export function cloudBackup(
  password: string,
  encrypt: boolean,
  full = false,
): Promise<TransmitReportDTO | null> {
  return callCommand<TransmitReportDTO | null>(COMMANDS.cloudBackup, { password, encrypt, full });
}

/** 云备份进度事件负载。`pack`＝本地打包（不确定），`upload`＝数据块与清单上传（done/total 确定）。 */
export interface CloudProgress {
  stage: "pack" | "upload";
  done: number;
  total: number;
  bytes: number;
}

/** 订阅云备份进度事件；非 Tauri 环境返回空实现。返回取消订阅函数。 */
export async function onCloudBackupProgress(cb: (p: CloudProgress) => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen<CloudProgress>("cloud-backup-progress", (e) => cb(e.payload));
}

/** 列出远端快照（新→旧）。 */
export function cloudList(): Promise<RemoteSnapshotDTO[]> {
  return callCommand<RemoteSnapshotDTO[]>(COMMANDS.cloudList);
}

/** 下载并重组指定快照到 staging，返回落地路径 + 是否加密（后端按包内容自动判定）。 */
export function cloudFetch(snapshotId: string): Promise<CloudBundleDTO> {
  return callCommand<CloudBundleDTO>(COMMANDS.cloudFetch, { snapshotId });
}

/** 「全量备份（读取）」：清空本地全部日记数据后，从指定云端快照完整还原。破坏性，需前端二次确认。 */
export function cloudFullRestore(snapshotId: string, password: string): Promise<ImportResultDTO> {
  return callCommand<ImportResultDTO>(COMMANDS.cloudFullRestore, { snapshotId, password });
}

/** 删除远端指定快照，返回删除的邮件数。 */
export function cloudDelete(snapshotId: string): Promise<number> {
  return callCommand<number>(COMMANDS.cloudDelete, { snapshotId });
}

/** 清理远端旧快照：只保留最新 keep 份，返回删除的邮件数。 */
export function cloudPrune(keep: number): Promise<number> {
  return callCommand<number>(COMMANDS.cloudPrune, { keep });
}

/** 彻底清空云端备份：删除文件夹内所有本应用备份邮件，返回删除数。 */
export function cloudPruneAll(): Promise<number> {
  return callCommand<number>(COMMANDS.cloudPruneAll, {});
}

/** 保存备份口令到系统安全区（持久模式）。 */
export function saveBackupPassword(password: string): Promise<void> {
  return callCommand<void>(COMMANDS.saveBackupPassword, { password });
}

/** 是否已保存备份口令。 */
export function getBackupPasswordStatus(): Promise<boolean> {
  if (!isTauri()) return Promise.resolve(false);
  return callCommand<boolean>(COMMANDS.getBackupPasswordStatus);
}

/** 清除系统安全区中的备份口令。 */
export function clearBackupPassword(): Promise<void> {
  return callCommand<void>(COMMANDS.clearBackupPassword);
}

// ---------- M5 §5.9：应用锁 / 数据目录 / 快照 ----------

/** 查询应用锁是否已开启。 */
export function appLockStatus(): Promise<AppLockStatusDTO> {
  return callCommand<AppLockStatusDTO>(COMMANDS.appLockStatus);
}

/** 设置 / 更换应用锁 PIN（4–8 位数字）。已开启时改 PIN 需 oldPin。 */
export function appLockSet(pin: string, oldPin?: string | null): Promise<void> {
  return callCommand<void>(COMMANDS.appLockSet, { pin, oldPin: oldPin ?? null });
}

/** 校验 PIN（未开启应用锁时恒为 true）。 */
export function appLockVerify(pin: string): Promise<boolean> {
  return callCommand<boolean>(COMMANDS.appLockVerify, { pin });
}

/** 关闭应用锁（需当前 PIN）。 */
export function appLockDisable(pin: string): Promise<void> {
  return callCommand<void>(COMMANDS.appLockDisable, { pin });
}

/** 数据目录信息。 */
export function dataDirs(): Promise<DataDirsDTO> {
  return callCommand<DataDirsDTO>(COMMANDS.dataDirs);
}

/** 用系统文件管理器打开应用数据目录。 */
export function openDataDir(): Promise<void> {
  return callCommand<void>(COMMANDS.openDataDir);
}

/** 在系统文件管理器中打开给定文件所在目录（备份「打开位置」）。 */
export function revealPath(path: string): Promise<void> {
  return callCommand<void>(COMMANDS.revealPath, { path });
}

/** 创建本地一致性快照，返回路径。 */
export function createSnapshot(label: string): Promise<string> {
  return callCommand<string>(COMMANDS.createSnapshot, { label });
}

/** 列出本地快照文件路径。 */
export function listSnapshots(): Promise<string[]> {
  return callCommand<string[]>(COMMANDS.listSnapshots);
}

/** F10：清空所有数据（移入回收站，30 天可恢复），返回条目数。 */
export function clearData(): Promise<number> {
  return callCommand<number>(COMMANDS.clearData);
}

/** F12：彻底删除回收站中的某条目（不可恢复）。 */
export function purgeEntry(id: string): Promise<void> {
  if (!isTauri()) {
    demoRemoveTrash(id);
    return Promise.resolve();
  }
  return callCommand<void>(COMMANDS.purgeEntry, { id });
}

/** F7：列出冲突副本。 */
export function listConflicts(): Promise<EntryDTO[]> {
  if (!isTauri()) return Promise.resolve(demoListConflicts());
  return callCommand<EntryDTO[]>(COMMANDS.listConflicts);
}

/** F8：草稿键列表（`date:category`）。 */
export function listDrafts(): Promise<string[]> {
  return callCommand<string[]>(COMMANDS.listDrafts);
}

/** F19：上次成功备份信息。 */
export function lastBackup(): Promise<LastBackupDTO | null> {
  return callCommand<LastBackupDTO | null>(COMMANDS.lastBackup);
}

/** F11：把诊断包保存到用户选择的文件（弹保存框），返回真实路径或 null。 */
export function saveDiagnostics(): Promise<string | null> {
  return callCommand<string | null>(COMMANDS.saveDiagnostics);
}

// ---------- 备忘录 ----------

export function listMemoCategories(): Promise<MemoCategoryDTO[]> {
  if (!isTauri()) return Promise.resolve(demoMemoCategories());
  return callCommand<MemoCategoryDTO[]>(COMMANDS.listMemoCategories);
}

export function addMemoCategory(label: string, color: string): Promise<MemoCategoryDTO> {
  return callCommand<MemoCategoryDTO>(COMMANDS.addMemoCategory, { label, color });
}

export function deleteMemoCategory(key: string): Promise<void> {
  return callCommand<void>(COMMANDS.deleteMemoCategory, { key });
}

export function renameMemoCategory(key: string, label: string, color: string): Promise<void> {
  return callCommand<void>(COMMANDS.renameMemoCategory, { key, label, color });
}

export function setMemoCategoryHidden(key: string, hidden: boolean): Promise<void> {
  return callCommand<void>(COMMANDS.setMemoCategoryHidden, { key, hidden });
}

export function listMemos(
  view: string,
  category?: string | null,
  query?: string | null,
): Promise<MemoDTO[]> {
  if (!isTauri()) return Promise.resolve(demoListMemos(view, category, query));
  return callCommand<MemoDTO[]>(COMMANDS.listMemos, { view, category: category ?? null, query: query ?? null });
}

export function createMemo(category?: string | null): Promise<MemoDTO> {
  if (!isTauri()) return Promise.resolve(demoCreateMemo(category));
  return callCommand<MemoDTO>(COMMANDS.createMemo, { category: category ?? null });
}

export function saveMemo(input: SaveMemoInputDTO): Promise<MemoDTO> {
  if (!isTauri()) return Promise.resolve(demoSaveMemo(input));
  return callCommand<MemoDTO>(COMMANDS.saveMemo, { input });
}

export function setMemoFav(id: string, fav: boolean): Promise<void> {
  return callCommand<void>(COMMANDS.setMemoFav, { id, fav });
}

export function setMemoPin(id: string, pin: boolean): Promise<void> {
  return callCommand<void>(COMMANDS.setMemoPin, { id, pin });
}

export function setMemoDone(id: string, done: boolean): Promise<MemoDTO> {
  if (!isTauri()) return Promise.resolve(demoSetMemoDone(id, done));
  return callCommand<MemoDTO>(COMMANDS.setMemoDone, { id, done });
}

export function deleteMemo(id: string): Promise<void> {
  if (!isTauri()) return demoDeleteMemo(id);
  return callCommand<void>(COMMANDS.deleteMemo, { id });
}

export function restoreMemo(id: string): Promise<void> {
  if (!isTauri()) {
    demoRestoreMemo(id);
    return Promise.resolve();
  }
  return callCommand<void>(COMMANDS.restoreMemo, { id });
}

export function purgeMemo(id: string): Promise<void> {
  if (!isTauri()) {
    demoPurgeMemo(id);
    return Promise.resolve();
  }
  return callCommand<void>(COMMANDS.purgeMemo, { id });
}
