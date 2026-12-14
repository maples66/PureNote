/**
 * IPC 类型契约：前端与 Rust 后端共享 DTO 与错误码。
 *
 * 唯一事实来源在 Rust 侧 `src-tauri/src/error.rs`（ErrorCode）与
 * `src-tauri/src/commands.rs`（各命令返回负载）。此处必须与之逐一对应，
 * 新增 / 改名要同时改两端，否则视为破坏 IPC 契约。
 */

/** 后端 `ErrorCode` 的稳定字符串编码（SCREAMING_SNAKE_CASE）。 */
export const ERROR_CODES = [
  "NOT_FOUND",
  "CONFLICT",
  "VALIDATION",
  "UNAUTHORIZED",
  "OFFLINE",
  "NETWORK",
  "INTERNAL",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** IPC 失败时后端序列化的负载。`message` 为面向用户的安全文案。 */
export interface IPCErrorPayload {
  code: ErrorCode;
  message: string;
}

/** 归一化后的前端错误对象，附带原始值便于本地调试。 */
export interface IPCError extends IPCErrorPayload {
  cause: unknown;
}

/** `ping` 命令返回负载，对应 Rust `PingResponse`（camelCase）。 */
export interface PingResponse {
  server: string;
  version: string;
  ready: boolean;
  timestamp: number;
}

/** 诊断包负载，对应 Rust `DiagnosticsBundle`（camelCase）。绝不含日记正文/密钥。 */
export interface DiagnosticsBundle {
  appName: string;
  appVersion: string;
  platform: string;
  arch: string;
  generatedAtMs: number;
  defaultLogLevel: string;
  privacy: {
    backupEnabled: boolean;
    realtimeSync: boolean;
    telemetry: boolean;
    appLockEnabled: boolean;
  };
  environmentNote: string;
}

/** 分类 DTO，对应 Rust `Category`（camelCase）。 */
export interface CategoryDTO {
  key: string;
  label: string;
  color: string;
  icon: string;
  sortOrder: number;
  isSystem: boolean;
}

/** 日记条目 DTO，对应 Rust `Entry`（camelCase）。 */
export interface EntryDTO {
  id: string;
  entryDate: string;
  categoryKey: string;
  title: string | null;
  /** ProseMirror 文档 JSON 字符串。 */
  bodyJson: string;
  wordCount: number;
  isConflict: boolean;
  deletedAt: number | null;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

/** 保存正文入参，对应 Rust `SaveEntryInput`（camelCase）。 */
export interface SaveEntryInput {
  id: string;
  title: string | null;
  bodyJson: string;
  plainText: string;
  expectedRevision?: number | null;
}

/** 搜索命中（后端已带 <mark> 高亮摘要）。 */
export interface SearchHitDTO {
  entryId: string;
  entryDate: string;
  categoryKey: string;
  title: string | null;
  snippet: string;
  /** F7：冲突副本标记。 */
  isConflict: boolean;
}

/** 搜索筛选（design-spec §5.4）。 */
export interface SearchFilterDTO {
  category?: string | null;
  media?: "image" | "audio" | "video" | "any" | null;
  dateFrom?: string | null;
  dateTo?: string | null;
}

/** 搜索分页结果。 */
export interface SearchResultDTO {
  hits: SearchHitDTO[];
  hasMore: boolean;
}

/** 媒体资源，对应 Rust `MediaAsset`（camelCase）。 */
export interface MediaAssetDTO {
  id: string;
  sha256: string;
  kind: "image" | "audio" | "video";
  mime: string;
  /** 存储层绝对路径（不用于 WebView 展示）。 */
  path: string;
  /** 媒体目录内文件名，供 `convertFileSrc` 生成可播放的 asset URL。 */
  url: string;
  width: number | null;
  height: number | null;
  bytes: number;
}

/** 日历某日聚合。 */
export interface CalendarDayDTO {
  date: string;
  dots: { key: string; color: string }[];
  extra: number;
  hasMedia: boolean;
  /** 当日条目摘要（月视图最多 3；周/日视图更多）。 */
  entries: CalendarEntryDTO[];
}

/** 日历当日条目摘要，对应 Rust `CalendarEntryBrief`。 */
export interface CalendarEntryDTO {
  id: string;
  title: string | null;
  snippet: string;
  mediaCount: number;
  categoryKey: string;
  categoryColor: string;
  coverKind: "video" | "image" | "audio" | null;
  coverPath?: string | null;
  wordCount: number;
}

/** 某月写作统计，对应 Rust `MonthStats`。 */
export interface MonthStatsDTO {
  entriesCount: number;
  totalWords: number;
}

/** 时光轴条目。 */
export interface TimelineEntryDTO {
  id: string;
  entryDate: string;
  /** F4 复合游标需要：条目创建时间戳，用于同日分页的稳定游标。 */
  createdAt: number;
  categoryKey: string;
  categoryColor: string;
  categoryIcon: string;
  title: string | null;
  snippet: string;
  mediaCount: number;
  coverKind: "video" | "image" | "audio" | null;
  /** M3：封面媒体主文件绝对路径（据此取缩略图）。 */
  coverPath?: string | null;
}

/** 上次备份信息，对应 Rust `LastBackup`（camelCase）。 */
export interface LastBackupDTO {
  path: string;
  snapshotId: string;
  entries: number;
  atMs: number;
}

/** 某天各分类数量。 */
export interface CategoryCountDTO {
  key: string;
  count: number;
}

/** 数据导出摘要，对应 Rust `ExportSummary`（camelCase）。 */
export interface ExportSummaryDTO {
  categories: number;
  entries: number;
  media: number;
  bytes: number;
}

/** 导入预览，对应 Rust `ImportPreview`。 */
export interface ImportPreviewDTO {
  appVersion: string;
  exportedAt: number;
  categories: number;
  entries: number;
  media: number;
  /** 目标库缺失、将被新建的分类数。 */
  newCategories: number;
  /** 同日期同分类会冲突的正式日记条数。 */
  conflictEntries: number;
  /** 媒体按内容哈希已存在、将被复用的条数。 */
  duplicateMedia: number;
}

/** 导入结果，对应 Rust `ImportResult`。 */
export interface ImportResultDTO {
  entriesImported: number;
  entriesSkipped: number;
  conflictCopies: number;
  mediaImported: number;
  mediaReused: number;
  categoriesCreated: number;
}

/** 导入冲突处理策略。 */
export type ImportStrategy = "skip" | "conflict";

/** 加密备份生成摘要，对应 Rust `BackupSummary`。 */
export interface BackupSummaryDTO {
  snapshotId: string;
  entries: number;
  categories: number;
  media: number;
  bytes: number;
}

/** 加密备份恢复预览，对应 Rust `RestorePreview`。 */
export interface RestorePreviewDTO {
  snapshotId: string;
  appVersion: string;
  exportedAt: number;
  categories: number;
  entries: number;
  media: number;
  newCategories: number;
  conflictEntries: number;
  duplicateMedia: number;
}

/** 邮箱云备份配置，对应 Rust `BackupConfig`（不含授权码）。 */
export interface BackupConfigDTO {
  enabled: boolean;
  provider: "local" | "imap" | "smtp";
  email: string;
  folder: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  prefix: string;
  maxShardBytes: number;
  keepSnapshots: number;
  smtpFallback: boolean;
  encrypt: boolean;
  passwordMode: "persistent" | "once";
}

/** 配置视图：配置 + 是否已存授权码。对应 Rust `BackupConfigView`。 */
export interface BackupConfigViewDTO {
  config: BackupConfigDTO;
  hasAuthCode: boolean;
}

/** 远端快照概览，对应 Rust `RemoteSnapshot`。 */
export interface RemoteSnapshotDTO {
  snapshotId: string;
  total: number;
  have: number;
  complete: boolean;
  bundleLen: number;
  dateMs: number;
}

/** 上传回执，对应 Rust `TransmitReport`。 */
export interface TransmitReportDTO {
  snapshotId: string;
  providerUsed: string;
  parts: number;
  bytes: number;
  uploaded: number;
  skipped: number;
}

/** 云端下载结果，对应 Rust `CloudBundle`（按包内容自动判定是否加密）。 */
export interface CloudBundleDTO {
  path: string;
  encrypted: boolean;
}

/** 应用锁状态，对应 Rust `AppLockStatus`。 */
export interface AppLockStatusDTO {
  enabled: boolean;
}

/** 数据目录信息，对应 Rust `DataDirs`。 */
export interface DataDirsDTO {
  dataDir: string;
  dbPath: string;
  mediaDir: string;
  snapshotsDir: string;
}

/** 命令名常量，集中管理避免拼写漂移。 */
export const COMMANDS = {
  ping: "ping",
  demoNotFound: "demo_not_found",
  collectDiagnostics: "collect_diagnostics",
  listCategories: "list_categories",
  addCategory: "add_category",
  deleteCategory: "delete_category",
  getTodayEntry: "get_today_entry",
  getOrCreateEntry: "get_or_create_entry",
  getEntryByDate: "get_entry_by_date",
  saveEntry: "save_entry",
  saveDraft: "save_draft",
  loadDraft: "load_draft",
  clearDraft: "clear_draft",
  searchEntries: "search_entries",
  calendarMonth: "calendar_month",
  calendarRange: "calendar_range",
  monthStats: "month_stats",
  timelinePage: "timeline_page",
  appendConflictCopy: "append_conflict_copy",
  todayCategoryCounts: "today_category_counts",
  softDelete: "delete_entry",
  listTrash: "list_trash",
  restoreEntry: "restore_entry",
  pickMediaFile: "pick_media_file",
  pickMediaFileByKind: "pick_media_file_by_kind",
  importImage: "import_image",
  importImageBytes: "import_image_bytes",
  importMediaFile: "import_media_file",
  importMediaBytes: "import_media_bytes",
  getMedia: "get_media",
  deleteMedia: "delete_media",
  restoreMedia: "restore_media",
  linkMedia: "link_media",
  gcMedia: "gc_media",
  pickExportPath: "pick_export_path",
  pickImportPath: "pick_import_path",
  exportBundle: "export_bundle",
  previewImportBundle: "preview_import_bundle",
  importBundle: "import_bundle",
  exportEntryDocument: "export_entry_document",
  createBackup: "create_backup",
  pickRestorePath: "pick_restore_path",
  previewRestore: "preview_restore",
  restoreBackup: "restore_backup",
  getBackupConfig: "get_backup_config",
  saveBackupConfig: "save_backup_config",
  setBackupAuth: "set_backup_auth",
  clearBackupAuth: "clear_backup_auth",
  backupTestConnection: "backup_test_connection",
  cloudBackup: "cloud_backup",
  cloudList: "cloud_list",
  cloudFetch: "cloud_fetch",
  cloudDelete: "cloud_delete",
  cloudPrune: "cloud_prune",
  cloudPruneAll: "cloud_prune_all",
  saveBackupPassword: "save_backup_password",
  getBackupPasswordStatus: "get_backup_password_status",
  clearBackupPassword: "clear_backup_password",
  appLockStatus: "app_lock_status",
  appLockSet: "app_lock_set",
  appLockVerify: "app_lock_verify",
  appLockDisable: "app_lock_disable",
  clearData: "clear_data",
  saveDiagnostics: "save_diagnostics",
  purgeEntry: "purge_entry",
  listConflicts: "list_conflicts",
  listDrafts: "list_drafts",
  lastBackup: "last_backup",
  dataDirs: "data_dirs",
  openDataDir: "open_data_dir",
  revealPath: "reveal_path",
  createSnapshot: "create_snapshot",
  listSnapshots: "list_snapshots",
} as const;

/** 判断任意值是否为受支持的错误码。 */
export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}
