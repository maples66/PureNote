/**
 * IPC 客户端封装：把 Tauri `invoke` 收敛成带类型的调用，并把后端错误
 * 归一化为 {@link IPCError}。组件层只与本模块打交道，不直接 import Tauri API。
 */
import { invoke } from "@tauri-apps/api/core";
import { COMMANDS, isErrorCode } from "./types";
import type { DiagnosticsBundle, IPCError, PingResponse } from "./types";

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

/** 生成不含用户内容的诊断文件名：sujian-diagnostics-<platform>-<时间戳>.json */
export function diagnosticsFileName(bundle: DiagnosticsBundle, now = new Date()): string {
  const ts = now.toISOString().replace(/[:.]/g, "-");
  return `sujian-diagnostics-${bundle.platform}-${ts}.json`;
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
