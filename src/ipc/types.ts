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
  path: string;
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
}

/** 时间轴条目。 */
export interface TimelineEntryDTO {
  id: string;
  entryDate: string;
  categoryKey: string;
  categoryColor: string;
  categoryIcon: string;
  title: string | null;
  snippet: string;
  mediaCount: number;
  coverKind: "video" | "image" | "audio" | null;
}

/** 某天各分类数量。 */
export interface CategoryCountDTO {
  key: string;
  count: number;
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
  timelinePage: "timeline_page",
  appendConflictCopy: "append_conflict_copy",
  todayCategoryCounts: "today_category_counts",
  softDelete: "delete_entry",
  listTrash: "list_trash",
  restoreEntry: "restore_entry",
  pickMediaFile: "pick_media_file",
  importImage: "import_image",
  importImageBytes: "import_image_bytes",
  getMedia: "get_media",
  deleteMedia: "delete_media",
  restoreMedia: "restore_media",
  linkMedia: "link_media",
  gcMedia: "gc_media",
} as const;

/** 判断任意值是否为受支持的错误码。 */
export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}
