import { describe, expect, it } from "vitest";
import { diagnosticsFileName, isTauri, normalizeError } from "./client";
import type { DiagnosticsBundle } from "./types";
import { ERROR_CODES, isErrorCode } from "./types";

describe("normalizeError", () => {
  it("透传合法的后端错误负载", () => {
    const err = normalizeError({ code: "OFFLINE", message: "当前离线" });
    expect(err.code).toBe("OFFLINE");
    expect(err.message).toBe("当前离线");
    expect(err.cause).toEqual({ code: "OFFLINE", message: "当前离线" });
  });

  it("缺 message 时给出空串而非崩溃", () => {
    const err = normalizeError({ code: "NOT_FOUND" });
    expect(err.code).toBe("NOT_FOUND");
    expect(err.message).toBe("");
  });

  it("未知字符串归为 INTERNAL 并保留原文", () => {
    const err = normalizeError("数据库连接失败");
    expect(err.code).toBe("INTERNAL");
    expect(err.message).toBe("数据库连接失败");
  });

  it("非法 code 归为 INTERNAL", () => {
    const err = normalizeError({ code: "WAT", message: "x" });
    expect(err.code).toBe("INTERNAL");
  });

  it("null/undefined 不崩溃", () => {
    expect(normalizeError(null).code).toBe("INTERNAL");
    expect(normalizeError(undefined).code).toBe("INTERNAL");
  });
});

describe("types 工具", () => {
  it("isErrorCode 与契约枚举一致", () => {
    expect(isErrorCode("CONFLICT")).toBe(true);
    expect(isErrorCode("NOPE")).toBe(false);
    expect(ERROR_CODES).toContain("UNAUTHORIZED");
    expect(ERROR_CODES).toContain("NETWORK");
    expect(ERROR_CODES.length).toBe(7);
  });
});

describe("运行环境判定", () => {
  it("jsdom 下不是 Tauri 宿主", () => {
    expect(isTauri()).toBe(false);
  });
});

describe("诊断包文件名", () => {
  it("只含平台与时间戳，不含用户内容", () => {
    const bundle = {
      appName: "素笺",
      appVersion: "0.1.0",
      platform: "windows",
      arch: "x86_64",
      generatedAtMs: 1,
      defaultLogLevel: "info",
      privacy: {
        backupEnabled: false,
        realtimeSync: false,
        telemetry: false,
        appLockEnabled: false,
      },
      environmentNote: "rust stable",
    } satisfies DiagnosticsBundle;
    const name = diagnosticsFileName(bundle, new Date("2026-12-09T10:00:00Z"));
    expect(name.startsWith("purenote-diagnostics-windows-")).toBe(true);
    expect(name.endsWith(".json")).toBe(true);
    expect(name).not.toContain("素笺");
  });
});
