# M0 设计/技术验证 · 状态记录

- 日期：2026-12-09
- 说明：M0 是进入完整施工前的风险闸门。本记录区分「已在本机以可复现证据验证」与「受设备/网络限制待真机/联网验证」，**不把未验证项当作已通过**。

## M0-01 · Tauri 2 Android 构建与原生插件
- ✅ 已验证：`tauri android init` 生成工程；`app/build.gradle.kts` minSdk=26；Rust 可编译 `aarch64-linux-android` 的 `libsujian_lib.so` 并注入 jniLibs。
- ✅ 已加 spike：`tauri-plugin-dialog`（能力 `dialog:default`）+ `pick_media_file` 命令，编译/clippy 通过——原生文件选择链路打通。
- ⚠️ 受阻：APK 打包需 Gradle 9.x + `kotlin-gradle-plugin:2.3.20`（本机未缓存且 maven 不可达）。
- ⛔ 待真机：文件对话框在 Android 真机的实际弹出、相机/录音原生能力实测。
- 复现（联网机器/CI）：`npm run android:init` → `npm run android:build -- --debug`。

## M0-02 · ProseMirror 中文 IME
- ✅ 已验证（合成事件层面）：`compositionstart/end` 期间不触发自动保存、字数冻结（`editor.test.ts` 合成守护用例 + Playwright e2e）。
- ⛔ 待真机：微软拼音 / 搜狗 / 讯飞 / Gboard 整句上屏的丢字·重复·光标跳跃——**无法在无头环境复现**，需真机按测试清单第 3 节执行。
- 结论：合成守护已就位；真机 IME 记录待补，M0-02 在拿到真机记录前不判通过。

## M0-03 · QQ 邮箱 IMAP/SMTP 实测
- 🟡 代码已实现 + 单测：`backup::provider` 完成 IMAP（connect/login/create/select/append/uid_search/uid_fetch/uid_store/expunge）+ SMTP 兜底（lettre relay/starttls_relay）+ 分片/重组/保留/幂等/门控；纯逻辑 8 项单测通过。本机已确认可达 `imap.qq.com:993`、`smtp.qq.com:465/587`。
- ⛔ 仍待真机往返：用真实账号 + 授权码跑 APPEND→SEARCH→FETCH→重组→恢复→删除、限流/断网/磁盘满，产出报告；属发布闸门（threat-model §8），需用户自测，不据未验证行为声称已在真实用户启用。
- 决策（更新）：默认关闭即零外联不变量仍由单测固定；邮箱 Provider 已落地但默认 off，用户需在设置「备份与恢复 → 邮箱云备份」填邮箱+授权码并开启后自测。

## M0-04 · 字体与包体验证
- ✅ 已接线：正文/界面字体切换（设置 store → `--sj-font-body`，文楷走 `--sj-font-kai`）。
- ⛔ 待补：LXGW WenKai / Ma Shan Zheng 的**子集化文件**（本机无字体资源、需下载与授权核对）；Windows/Android 渲染一致性与包体预算需真机验证。
- 风险：无完整中文覆盖时不得出现豆腐字——上线前必须以子集 + 系统回退验证。

## M0-05 · SQLite / Rust 绑定
- ✅ 已完成：见 `docs/adr/ADR-001-sqlite-rust-binding.md`（crate、单连接+Mutex、迁移 user_version、事务、错误码、FTS、平台注意）。

## M0-06 · 安全威胁模型
- ✅ 已完成草案：见 `docs/threat-model.md`（资产/边界/威胁/密钥协议/nonce/元数据/恢复流程/发布闸门）。待 Security 评审定稿。

## M0 退出判断
- 可进入 M1/M2 编码：M0-05、M0-06 已交付；M0-02 合成层已验证。
- 阻塞项：M0-01（APK/真机）、M0-02（真机 IME）、M0-03（邮箱）、M0-04（字体子集）——均因**设备或网络**受限，需在具备条件的环境补做，**不以未验证结论进入相应发布闸门**。
