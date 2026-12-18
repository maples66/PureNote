# 素笺 PureNote · 应用工程

Tauri 2 + React 19 + TypeScript + Rust + SQLite 的私人日记应用。本目录是当前工作副本，
对应《开发实施计划 v2.0》的 **M1 工程底座（§5.1）已完成脚手架** 阶段。

## 技术栈

- 桌面/移动壳：Tauri 2（Windows x64/arm64、Android API 26+）
- 前端：React 19 + TypeScript（strict）+ Vite 8
- 后端：Rust（edition 2021）
- 编辑器：ProseMirror（待接入）｜ 数据：SQLite（待接入）

## 环境要求

- Node ≥ 20、Rust stable（本地验证用 rustc 1.100）
- Windows：WebView2 Runtime + MSVC 生成工具
- Android：Android SDK/NDK + JDK（首次运行 `npm run tauri android init` 之前安装）

## 本地启动

```bash
npm install          # 安装依赖
npm run dev          # 仅前端（浏览器预览，无后端 IPC）
npm run tauri dev    # 桌面开发（含 Rust 后端 / IPC）
```

## 常用命令

```bash
npm run lint            # ESLint（flat config）
npm run typecheck       # tsc --noEmit
npm run format          # Prettier 写入
npm run test            # Vitest 单测/组件测试
npm run test:e2e        # Playwright（先 npm run test:e2e:install 下载浏览器）
npm run build           # tsc 校验 + vite build
npm run tauri build     # 桌面安装包
npm run tauri android init   # 首次初始化安卓工程（需 SDK）
npm run tauri android dev / build
```

## 目录结构

```
src/
  styles/tokens.css      # 设计令牌（唯一颜色/间距/字体来源）
  styles/base.css        # 全局基础样式
  components/            # 设计系统组件（AppShell / Icon ...）
  ipc/types.ts           # 前端↔Rust 共享 DTO 与错误码
  ipc/client.ts          # 类型化 invoke 封装与错误归一化
  features/              # 业务域模块（见其 README）
  assets/icons/          # 远山极简线条 SVG 图标（87 枚，内联、currentColor；预览见 docs/assets/icon-gallery.html）
src-tauri/
  src/error.rs           # IPC 错误契约（唯一来源）
  src/commands.rs        # Tauri 命令（不直接碰 DB/文件）
  src/lib.rs             # 装配插件/命令/日志
  capabilities/          # 权限白名单
```

## 设计基线

视觉规则见交付包 `docs/design-spec-v2.0.md`；工程规则见 `docs/implementation-plan-v2.0.md`。
`docs/prototype/sujian-ui-template.html` 仅为视觉示意，须用真实业务组件替换，不得当作已完成功能。

## 当前状态与后续

- ✅ M1 §5.1：双端工程、strict TS、ESLint/Prettier/Vitest/Playwright、分层、IPC 类型契约、CI。
- ⏳ M1 §5.2–5.4：组件库、五页骨架、ProseMirror 编辑器与自动保存。
- ⏳ M1 §5.3：SQLite 迁移、`entry_get_or_create`、同日同分类唯一索引。
- ⏳ Android：`tauri android init`（需 SDK/NDK/JDK）；桌面 x64/arm64 见 `tauri build --target`。
- ⏳ M4 加密备份、M5 应用锁/无障碍/签名发布。

> 底座阶段的界面为占位内容，未接入真实数据与后端能力的按钮不得视为已实现。
