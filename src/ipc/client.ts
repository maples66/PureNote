/**
 * IPC 客户端封装：把 Tauri `invoke` 收敛成带类型的调用，并把后端错误
 * 归一化为 {@link IPCError}。组件层只与本模块打交道，不直接 import Tauri API。
 */
import { invoke } from "@tauri-apps/api/core";
import { COMMANDS, isErrorCode } from "./types";
import type {
  CalendarDayDTO,
  CategoryCountDTO,
  CategoryDTO,
  DiagnosticsBundle,
  EntryDTO,
  IPCError,
  MediaAssetDTO,
  PingResponse,
  SaveEntryInput,
  SearchFilterDTO,
  SearchResultDTO,
  TimelineEntryDTO,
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

export function getTodayEntry(categoryKey: string): Promise<EntryDTO> {
  return callCommand<EntryDTO>(COMMANDS.getTodayEntry, { category: categoryKey });
}

export function getOrCreateEntry(date: string, categoryKey: string): Promise<EntryDTO> {
  return callCommand<EntryDTO>(COMMANDS.getOrCreateEntry, { date, category: categoryKey });
}

export function getEntryByDate(date: string, categoryKey: string): Promise<EntryDTO | null> {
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

// ---------- M2：搜索 / 日历 / 时间轴 / 冲突副本 ----------

export function searchEntries(
  query: string,
  filter?: SearchFilterDTO,
  offset = 0,
  limit = 50,
): Promise<SearchResultDTO> {
  return callCommand<SearchResultDTO>(COMMANDS.searchEntries, {
    query,
    filter: filter ?? null,
    offset,
    limit,
  });
}

export function calendarMonth(year: number, month: number): Promise<CalendarDayDTO[]> {
  return callCommand<CalendarDayDTO[]>(COMMANDS.calendarMonth, { year, month });
}

export function timelinePage(beforeDate?: string | null, limit = 50): Promise<TimelineEntryDTO[]> {
  return callCommand<TimelineEntryDTO[]>(COMMANDS.timelinePage, {
    beforeDate: beforeDate ?? null,
    limit,
  });
}

export function appendConflictCopy(date: string, categoryKey: string): Promise<EntryDTO> {
  return callCommand<EntryDTO>(COMMANDS.appendConflictCopy, { date, category: categoryKey });
}

export function todayCategoryCounts(date: string): Promise<CategoryCountDTO[]> {
  return callCommand<CategoryCountDTO[]>(COMMANDS.todayCategoryCounts, { date });
}

export function softDelete(id: string): Promise<void> {
  return callCommand<void>(COMMANDS.softDelete, { id });
}

export function listTrash(): Promise<EntryDTO[]> {
  return callCommand<EntryDTO[]>(COMMANDS.listTrash);
}

export function restoreEntry(id: string): Promise<EntryDTO> {
  return callCommand<EntryDTO>(COMMANDS.restoreEntry, { id });
}

// ---------- M3：媒体 ----------

/** 打开原生文件选择框，返回所选路径（M0-01 spike）。 */
export function pickMediaFile(): Promise<string | null> {
  return callCommand<string | null>(COMMANDS.pickMediaFile);
}

/** 导入图片：内容寻址、去重、方向/EXIF 处理、缩放。返回 mediaId 资源。 */
export function importImage(path: string): Promise<MediaAssetDTO> {
  return callCommand<MediaAssetDTO>(COMMANDS.importImage, { path });
}

/** 从字节导入图片（拖拽/剪贴板粘贴）。 */
export function importImageBytes(bytes: number[]): Promise<MediaAssetDTO> {
  return callCommand<MediaAssetDTO>(COMMANDS.importImageBytes, { bytes });
}

export function getMedia(id: string): Promise<MediaAssetDTO> {
  return callCommand<MediaAssetDTO>(COMMANDS.getMedia, { id });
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
