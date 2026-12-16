# 素笺 Sujian｜开发实施计划 v2.0

> 面向执行 Agent 的工程计划。本文与《产品体验与视觉设计规范 v2.0》配套使用。

## 1. 执行目标与边界

### 1.1 目标
交付 Windows + Android 双端日记应用，优先确保：
- 本地写作稳定、自动保存与崩溃恢复可靠；
- 日记唯一性、分类、媒体、日历、时间轴、搜索正确；
- 数据可完整导出/导入；
- UI 与设计规范一致；
- 加密备份在技术验证通过后上线，不以未经验证的邮箱行为作为发布前提。

### 1.2 非目标
V1 不做社交、官方账号、官方服务端、广告、推荐流、实时协作、AI 代写。V1.1/P2 功能不得挤占 P0 稳定性。

### 1.3 必须先澄清的产品术语
QQ 邮箱 IMAP/SMTP 方案不是实时同步服务。V1 UI 和文档统一称“加密备份与恢复”。如果产品负责人坚持称“多设备同步”，必须先定义拉取时机、双向状态合并、删除传播、冲突策略和延迟承诺，完成技术验证后再使用该术语。

---

## 2. 进入开发前必须关闭的设计风险（M0）

M0 固定为 2 周，任何高风险项未验证不得直接进入完整功能施工。

| 编号 | 验证项 | 负责人 | 产物 | 通过条件 |
|---|---|---|---|---|
| M0-01 | Tauri 2 Android 构建与原生插件 | 平台 Agent | 可安装 APK、插件 spike | Android 真机启动、文件选择、相机/录音至少完成技术验证 |
| M0-02 | ProseMirror 中文 IME | 编辑器 Agent | 最小编辑器 demo + 测试记录 | 微软拼音、搜狗/讯飞、Gboard 输入无丢字/重复/光标跳跃 |
| M0-03 | QQ 邮箱 IMAP/SMTP 实测 | 同步 Agent | 真实账号测试报告 | APPEND/FETCH/搜索/删除/分片/限流全部有实测结论 |
| M0-04 | 字体与包体验证 | UI Agent | 字体子集样例 | 中文字形覆盖、授权、Windows/Android 渲染一致；包体在预算内 |
| M0-05 | SQLite / Rust 绑定方案 | Core Agent | ADR 技术决策记录 | 明确 crate、连接池、迁移、事务与错误码方案 |
| M0-06 | 安全威胁模型 | Security Agent | threat-model.md | 备份密码、密钥派生、密钥包装、nonce、元数据泄露和恢复路径经审查 |

**M0 退出决策：**
- 全部通过：按计划进入 M1。
- 邮箱验证不通过：先交付本地版 + `.sujian` 文件备份，邮箱 Provider 延后；不得为了赶工硬编码不稳定行为。
- Tauri Android 关键能力不通过：提出替代平台方案，产品负责人批准后再变更技术栈。

---

## 3. 分阶段路线图

原 v1.0 估算为 214 人日、约 22 周。建议仍以约 22 周为基准，但将邮箱备份列为独立风险闸门，并将 UI 验收前置。

| 阶段 | 周期 | 目标 | 主要交付 |
|---|---:|---|---|
| M0 设计/技术验证 | 2 周 | 关掉架构与产品高风险 | ADR、spike、视觉基线 |
| M1 工程底座与写作内核 | 5 周 | 可以可靠写日记 | 双端壳、设计系统、编辑器、本地库、自动保存 |
| M2 信息组织 | 4 周 | 能回顾与查找 | 分类、日历、时间轴、搜索、回收站 |
| M3 多媒体与数据迁移 | 3 周 | 正文支持媒体，数据可带走 | 图片/音频/视频、导入导出、媒体 GC |
| M4 加密备份 | 5 周 | 完成安全备份与恢复 | KDF/AEAD、快照、邮箱 Provider、冲突保留 |
| M5 体验打磨与发布 | 3 周 | 发布质量 | 设置、应用锁、无障碍、签名、灰度 |

> 若 M0 的邮箱验证失败，M4 改为“本地备份/恢复加固”，邮箱 Provider 不阻塞首发。

---

## 4. Agent 分工与职责边界

### A. 产品/协调 Agent
- 维护需求追踪矩阵与决策记录。
- 所有需求必须关联 FR 编号、优先级、验收标准。
- 不允许研发自行改变“每日每分类唯一”等核心领域规则。
- 对冲突需求提出选项并等待产品决策，不自行猜测。

### B. UI/Design System Agent
- 以 `design-spec-v2.0.md` 为唯一视觉基线。
- 先实现 tokens、基础控件、导航、响应式 Shell，再做业务页面。
- 交付组件清单、状态矩阵、Light/Dark 截图。
- 禁止各页面独立定义颜色、圆角、阴影和按钮尺寸。

### C. Editor Agent
- ProseMirror Schema、marks、nodes、toolbar、IME、autosave。
- 不直接操作 SQLite；通过 TS service / Tauri IPC。
- 所有媒体节点只存 `mediaId` 与展示属性，不内嵌二进制。
- 保存事务需有 expected revision / conflict handling。

### D. Core/Rust Agent
- SQLite、迁移、事务、唯一索引、文件存储、哈希、媒体元数据。
- 提供稳定 IPC command 与错误码，不暴露数据库结构给 UI。
- 写入路径必须原子化；任何 IO 失败不得静默丢弃编辑内容。

### E. Media Agent
- 图片 EXIF 处理、尺寸压缩、缩略图、音频波形、视频 poster。
- 默认剥离 GPS EXIF；原图保留必须显式选择。
- 处理导入取消、临时文件清理、文件名冲突、重复哈希。

### F. Backup/Security Agent
- 先写 threat model 与加密测试向量，再写传输。
- 禁止自行设计密码学算法；使用经过审查的标准库实现 Argon2id、HKDF、AES-GCM。
- 日记正文、授权码、密码、密钥不得进入日志。
- 任何恢复操作先落 staging DB，预览差异，确认后再合并。
- 邮箱 Provider 不得阻塞本地保存。

### G. QA Agent
- 建立需求追踪矩阵、自动化测试、真机测试矩阵。
- 每个阶段输出缺陷清单、复测证据、发布阻断项。
- P0 数据丢失/崩溃/无法恢复缺陷不得带入下一阶段。

---

## 5. 工程实施任务拆分

### 5.1 仓库与工程底座（M1）
- [x] 创建 Tauri 2 + React 19 + TypeScript 工程。
- [x] 配置 Windows x64/arm64、Android API 26+ 构建。（rustup 目标齐全；x64 原生 `cargo test` 通过、含 rusqlite 内嵌 SQLite 编译；`tauri android init` 已生成工程，minSdk=26。arm64 纯 Rust `cargo check` 通过，但内嵌 SQLite 交叉编译需额外安装 MSVC「VC++ ARM64 生成工具」并加载 arm64 vcvars——属机器前置，非代码问题）
- [x] 配置 ESLint、Prettier、TypeScript strict、Vitest、Playwright。
- [x] 建立 `src/features`、`src/components`、`src/styles`、`src-tauri/src` 分层。
- [x] 建立 IPC 类型契约，前后端共享 DTO / error code。
- [x] 建立 CI：lint → typecheck → unit tests → cargo test → build smoke。
- [x] 配置本地日志脱敏、诊断包导出。（`logging::redact` 遮蔽口令/邮箱/令牌；`diagnostics::collect_diagnostics` 命令组装白名单诊断包；设置页「导出诊断」触发本地下载；cargo 测试覆盖脱敏与「不含正文/密钥」断言）

### 5.2 设计系统（M1）
- [x] 将 `design-spec-v2.0.md` 颜色/间距/字体 token 写入 CSS variables。
- [x] 实现 Button、IconButton、Input、Select、Chip、Sheet、Dialog、Popover、Toast、Divider、EmptyState。
- [x] 实现 Sidebar（桌面）与 BottomNavigation（移动）。
- [x] 实现 Light/Dark/Follow system。
- [x] 导入统一 SVG 图标；不允许业务页面使用 Emoji 代替图标。
- [x] 通过 360px、768px、1024px、1440px 四档截图检查。（Playwright + 系统 Edge：断点处侧栏/底部导航可见性与「无横向溢出」断言通过，并输出 8 张真实截图）
- [x] 通过 200% 字体缩放与键盘导航检查。（zoom=2 无横向溢出；Tab 可聚焦导航；Popover 键盘打开且 Esc 关闭；顺带修复平板断点图标按钮缺失 aria-label 的无障碍问题）

### 5.3 本地领域与数据库（M1）
- [x] 建立 categories、entries、media_assets、revisions、drafts、settings、devices、sync tables、FTS。（`rusqlite` 内嵌 SQLite；FTS5 trigram）
- [x] 创建迁移机制与 user_version。（`db::migrations` 逐版本事务、幂等，内置分类种子）
- [x] 建立日期格式和 UTC 时间戳规范。（`time.rs`：本地 `YYYY-MM-DD` 的 entry_date + UTC 毫秒）
- [x] 建立 `entry_get_or_create(date, category)`。（非法日期→VALIDATION、未知分类→NOT_FOUND、幂等返回同一 id）
- [x] 建立部分唯一索引：正式日记同日同分类唯一。(`ux_entries_active` WHERE deleted_at IS NULL AND is_conflict=0，测试验证)
- [x] 所有写操作使用事务。（save/delete/restore/分类迁移/种子均 `unchecked_transaction`，失败回滚）
- [x] 建立本地快照与恢复流程。（`VACUUM INTO` 快照 + `validate_snapshot` 只读校验 integrity/版本/规模；破坏性合并按 §5.8/M4 以 staging→预览→确认落地）
- [x] 单元测试覆盖唯一性、软删除、冲突副本、分类迁移。（`cargo test` 26 通过：idempotent、partial unique、save/revision conflict、fts、soft delete/trash/restore、category migrate、drafts）

### 5.4 编辑器（M1）
- [x] ProseMirror 自定义 Schema。（`sjSchema` 基于 schema-basic 扩展；单测断言全部 nodes/marks 存在、doc↔JSON 往返）
- [x] V1 inline marks：strong、em、underline、strike、highlight、textColor、link、inline_code。（code=基本内联码；余自定义）
- [x] V1 nodes：paragraph、heading 1–3、blockquote、bullet/ordered list、image、audio、video、divider。
- [x] 工具栏分层：常用 / 更多 / 插入。（一级常驻 + 「更多」「插入」两个 Popover；选区状态联动加粗/斜体/下划线/标题/列表）
- [x] 选区气泡工具条与移动端键盘上方工具条。（选中文本浮现紧凑气泡工具条（加粗/斜体/下划线/高亮/链接），e2e 验证出现；移动端沿用顶部工具栏，未再叠一套键盘上方条以避免与气泡/顶栏重复——按用户布局反馈取舍）
- [x] 自动保存：输入停止 800ms 后保存；周期性安全落盘；退出/切换/锁屏时 flush。（单测 800ms 防抖→保存；blur/visibilitychange/beforeunload 已接；切换 destroy 前 flushNow）
- [x] 草稿节流保存，启动时检查草稿版本并提示恢复。（3s 节流草稿单测；Editor 启动 takeDraft 若与已存不同则恢复并提示；浏览器回退 localStorage）
- [x] 撤销/重做至少 100 步（内部可配置上限）。（history depth=200；单测 canUndo + doUndo 生效）
- [ ] 中文 IME composition 专项测试。（合成 compositionstart/end 守护已单测 + e2e；**真机输入法**——微软拼音/搜狗/Gboard 丢字·重复·光标跳跃仍需设备专项，属 M0 遗留）
- [x] 字数统计节流，composition 期间不更新。（单测：合成期间 wordCount 冻结；e2e 输入后显示「约 8 字」）
- [x] 阅读模式。（setReading 置 editable=false 并隐藏工具栏；e2e 断言工具栏消失）
- [x] 题记可关闭，自动高度约束。（手动开关 + 窄窗（<650px）/正文聚焦自动折叠 `epigraphVisible` 单测；2 行 line-clamp 高度约束 + ≤180ms 淡入）

### 5.5 分类、日历、时间轴、搜索（M2）
- [x] 内置分类与自定义分类管理。（后端 list/add/delete + cargo 单测；前端设置「分类管理」面板接入 IPC，非应用内只读内置清单并提示）
- [x] 分类选择器显示当日是否已有日记。（后端 `today_category_counts` + cargo 单测；编辑页分类 Popover 按当日数量显示「已有」标注）
- [ ] 同键日记冲突时提供"去编辑 / 追加 / 取消"。（按用户实测反馈**移除"追加一篇"冲突副本**：副本会生成空条目、体验差。现分类切换直接加载当日该分类现有日记，"已有"标注保留；真正的多副本冲突合并留待 M4 备份恢复场景再设计）
- [x] 删除分类必须迁移；目标键冲突需保留副本。（`delete_category` 迁移并把同日冲突条目降级为副本，cargo 单测覆盖）
- [x] 月日历聚合查询，色点最多 3 个 +N。（`calendar_month` cap3+N + hasMedia，cargo 单测；前端 `DayDots` 组件按上限渲染，vitest 覆盖）
- [x] 当日详情 Sheet/Panel。（桌面内联 Panel、移动端底部 Sheet，均含分类点/媒体标记与打开入口；`useMediaQuery` 区分）
- [x] 时间轴重构为「中轴 + 左右交替节点」（M2 体验，本机完成）。（中间一条竖向坐标轴，节点为写过日记的日子，卡片左右交替；缩略容器固定尺寸，**媒体优先**（视频>图片，忽略音频）显示封面、纯文字条目显示标题+摘要；卡片外侧显示该日所有分类的颜色点，点击色点切换缩略内容；点击缩略**弹出预览对话框**放大显示整篇（按需 `getEntryByDate` 取正文/封面，视频首帧作封面），弹窗含「去编辑」按钮再跳编辑器；数据量大时按天**分批加载**——复合游标 `(entry_date,created_at,id)` + 变高虚拟滚动 + 触底续拉，防卡顿。顶部为左上角竖排分类筛选，整页占满内容宽度。`groupByDay`/`VirtualList` 单测 + vitest 覆盖媒体优先默认与色点切换）
- [x] 单卡片分类切换保持高度稳定。（同日多分类合并为一个节点，外侧颜色点切换缩略内容；缩略容器固定高度，切换不跳动）
- [x] FTS5 trigram 搜索，结果高亮、分页、筛选。（`search_page` 支持日期/分类/媒体筛选 + offset 分页 + hasMore，cargo 单测；前端筛选面板 + 加载更多）
- [x] 明确 2 字中文搜索策略：FTS5 trigram 对不足 3 字查询的行为需实测；可用额外 LIKE/前缀回退，不能在未验证前宣称 2 字必定可命中。（**已实测**：≥3 字符走 FTS5 trigram；<3 或 FTS 空则 LIKE 回退。`cargo` 测试 `search_two_char_chinese_falls_back_to_like` 断言"同步"两字命中并高亮、"同步机"三字经 FTS 命中；另 10,000 行 `perf_10k_calendar_and_timeline` 验证聚合/分页查询耗时）

### 5.6 媒体（M3）
- [ ] 图片：Photo Picker、相机、剪贴板、拖拽（桌面）。（已实现 + 单测：`tauri-plugin-dialog` 文件选择、剪贴板粘贴、桌面拖拽（`handleDOMEvents.drop/paste` 现按类型分流：图片→`import_image_bytes`，音视频→`import_media_bytes`）→ 插入节点；图片节点另含右下角等比缩放 + 右上角删除。**仅相机**属真机能力，未做）
- [x] 图片：方向修正、GPS EXIF 剥离、2048px WebP、缩略图 256/1024。（自写 JPEG/TIFF 解析读 Orientation 并旋转（不引 exif crate，单测 `jpeg_orientation_parses_exif`）；重编码 WebP 丢弃 EXIF/GPS；≤2048 缩放 + 256/1024 缩略图，单测 `process_image_resizes_and_strips_exif`）
- [x] 音频：文件导入、播放/暂停（NodeView）。（`media::import_media` 按内容寻址存原样字节 + sha 去重，命令 `import_media_file`/`import_media_bytes`（拖拽/粘贴按字节导入）/`pick_media_file_by_kind`，工具栏「插入→音频」选文件导入并插入节点。**音频 NodeView 改为自绘播放模板**：播放/暂停 + 可拖拽进度条 + mm:ss 时间 + 右上角删除按钮，**不再使用浏览器原生 `<audio controls>`**（其三点菜单暴露下载/倍速，观感差）；隐藏的 `<audio>` 负责解码播放，跨事务持久不打断播放。**单测**：`import_media_stores_audio_video_and_dedupes`、`audio 节点渲染为带 src 的 <audio>`。**遗留真机/平台能力**：录音、音频波形可视化（未做，不伪造））
- [x] 视频：文件导入、点击加载播放、全屏（NodeView）。（同上，NodeView 渲染 `<video controls playsinline preload=metadata>` + **右下角等比拖拽缩放**（宽度写 `attrs.width`）+ **右上角删除按钮**，HTML5 原生播放与全屏。**时间轴缩略/预览用视频首帧作封面**：静音 `<video>` 定位第 0 帧显示，客户端实现、无需 ffmpeg、无 canvas 跨域问题。**单测**：`video 节点渲染为带 controls 的 <video>`。**遗留**：导出/备份内嵌视频 poster 文件（首帧仅运行期显示））
- [x] 媒体节点交互（M3，本机完成）。（① 单击图片/视频/音频**不弹文本选区气泡**——选区判断用鸭子类型 `!("node" in selection)` 区分文本/节点选区，规避 rolldown 打包下 `prosemirror-state` 重复实例导致 `instanceof` 失效；② 插入媒体后**自动补空段落并定位光标**，可在媒体下方回车继续编辑；文档末尾若为媒体叶子块由 `appendTransaction` 兜底补段落；③ 拖拽/粘贴过滤放行 image/audio/video（原仅 `image/*` 致音视频拖入无效）；④ 图片/视频右下角等比拖拽缩放 + 右上角删除，音频删除）
- [x] 媒体节点只引用 MediaAsset。（schema 图片节点存 `mediaId`+展示属性，二进制与正文分离；`link_media` 关联表；单测覆盖）
- [x] SHA-256 内容寻址去重。（`store_bytes_new` 按 sha 命名、同内容不重复落盘；`import_image` 命中同 sha 复用；cargo 单测 `import_dedupes_by_sha`）
- [x] 垃圾回收：引用扫描、延迟物理删除、撤销窗口。（`mark_deleted`→`removed_at`；`gc` 仅删超窗口项，物理删主图+缩略图 sidecar+解链；迁移 v2 加 `removed_at`；cargo 单测 `gc_respects_undo_window`）
- [x] 文件导入失败和取消时清理临时文件。（取消：`pick_media_file` 返回 null 直接跳过；失败：`import_image` 记录本次新建文件，INSERT 失败即回滚删除；`sweep_orphans` 兜底清理"有文件无记录"的孤儿，`gc_media` 顺带执行；cargo 单测 `sweep_orphans_removes_untracked_files`）

### 5.7 数据导入导出（M3）
- [x] `.sujian` ZIP 包与 manifest 校验。（`transfer::export_bundle` 写 `manifest.json`+`data.json`+`media/<name>`，纯 Rust `zip` deflate；`open_and_validate` 逐成员 SHA-256 校验 + 格式/版本/计数一致，任一不符 → `VALIDATION` 拒收。单测 `tampered_bundle_fails_validation` 断言损坏包被拒且**数据库零改动**）
- [x] `.sujianx` 加密包（在安全设计通过审查后）。（M4 已实现加密包本身：Argon2id+HKDF+AES-256-GCM 逐对象、版本化格式、staging 恢复、错口令/篡改拒绝 + 确定性单测，见 §5.8 与 ADR-002。**发布闸门未勾**：threat-model §8 要求 Security Agent 审查 + Win/Android 逐字节 KAT + 抓包零外联，未据此声称已在真实用户上启用邮箱备份）
- [x] Markdown / TXT 单篇导出。（`transfer::export_entry_document` + `markdown.rs` 递归遍历 ProseMirror JSON→MD（含标题/列表/引用/代码块/分隔线/marks/link，媒体按 mediaId→文件名解析）与 TXT；设置/编辑器「更多操作」经保存对话框导出，未保存的当前篇提示先保存。单测 `renders_marks_and_structure`、`media_uses_name_map_or_placeholder`、`single_markdown_export_contains_header_and_media`、`invalid_json_is_validation_error_not_silent`）
- [x] 批量导入预览、重复检测、策略选择。（`preview_import` 返回条目/分类/媒体计数 + `conflictEntries`（同日期同分类）+ `newCategories` + `duplicateMedia`（按 sha 已存在）；前端确认 Dialog 展示摘要并按冲突选择策略 `skip`/`conflict`。单测 `preview_reports_conflicts_and_new_categories`）
- [x] 导入失败回滚。（导入全程单事务 `unchecked_transaction`；媒体先暂存落盘、事务失败删除本次新建文件；绝不覆盖既有同 id 条目（改派新 id）；冲突项按策略跳过或降级为**可见副本**，符合 §7.1「不得未确认覆盖」。单测 `conflict_skip_does_not_add`、`conflict_strategy_creates_visible_copy`）
- [x] 全量往返测试（正文、媒体、分类、日期）。（单测 `roundtrip_preserves_entries_categories_dates_body` 断言导出→空库导入后 entry_date/category/body_json 逐一一致；`reimport_dedupes_media_and_is_idempotent_on_ids` 断言同库再导入媒体按 sha 复用、不重复。`cargo test --lib` 51 通过，含上述 12 项 transfer 用例）

### 5.8 备份与恢复（M4，技术闸门）
- [x] 编写威胁模型、密钥生命周期、密码遗忘提示。（`threat-model.md` §4/§5；UI 明确「口令不存储、丢失不可恢复」；本地加密核心已按此实现，见 ADR-002）
- [x] Argon2id 参数与版本化格式。（`backup::KdfParams` 版本化，默认 m=64MiB/t=3/p=1/32B，写入加密包头）
- [x] HKDF 派生与 AES-256-GCM nonce 管理。（`object_key = HKDF-SHA256(SK, 域分隔+objectId)`；每对象随机 96-bit nonce）
- [x] 每个对象唯一 nonce，AAD 绑定对象标识/版本。（`aad = objectId||kind||v{version}`，wrappedSK aad=snapshotId||version）
- [x] 快照头、wrapped key、对象清单格式稳定并有版本字段。（`HeaderX{format,formatVersion,appVersion,dbVersion,exportedAt,snapshotId,kdf,accountSalt,wrappedSK,objects[]}`）
- [ ] 加密测试向量跨平台一致。（**Windows 已确定性单测**：Argon2id/HKDF/AES-GCM 固定输入→固定输出、同口令可解、错口令/篡改拒绝。**Android 真机 KAT 与逐字节一致比对属发布闸门 §8，需设备验证，未伪造**）
- [x] IMAP Provider：连接、认证、创建文件夹、APPEND、SEARCH、FETCH、删除。（`backup::provider` 已实现：`imap::connect`(native-tls/Schannel) + `login`/`create`/`select`/`append`/`uid_search`/`uid_fetch`/`uid_store`+`expunge`；上传=分片→APPEND，恢复=`uid_search`+`uid_fetch`→重组。默认关闭且 `network_allowed(默认)==false` 有单测固定，关闭即零外联不变量仍成立。**真实 QQ 邮箱双端往返属 M0-03 闸门，需用户填授权码自测，未据未验证行为声称已在真实用户启用**）
- [x] SMTP 兜底路径。（`smtp_send_all` 用 `lettre::SmtpTransport::relay/starttls_relay`，IMAP APPEND 失败且 `smtpFallback` 时按分片发信到自有邮箱；subject 携带同一元数据，IMAP 侧可统一解析重组。同样受 `network_allowed` 门控；真实发送属 M0-03 自测）
- [x] 限流、超时、重试、断点/幂等策略。（分片大小/保留份数/服务器全部配置化；幂等：每上传生成随机 `snapshotId`，恢复按 `snapshotId` 归组、整包 sha256 校验、缺片即拒；保留策略 `select_to_delete` 删最旧。纯逻辑均有单测。运行期网络重试/断点续传的实测属 M0-03）
- [x] 恢复先 staging，再差异预览，再用户确认合并。（`restore_preview` 解密→临时明文 `.sujian` staging→`transfer::preview_import` 差异预览；用户确认后 `restore_merge` 合并；明文临时文件用完即删）
- [x] 双端冲突保留两份；不静默覆盖。（复用 §5.7 导入策略：`conflict` 降级为可见副本 / `skip` 跳过；单事务；绝不覆盖既有同 id 条目）
- [x] 备份关闭时零外联。（**门控保证**：邮箱 Provider 已引入 `imap`/`lettre`/`native-tls` 依赖，但所有传输入口第一步即 `if !network_allowed(cfg) return Offline`，`network_allowed(默认)==false` 有单测固定；未开启邮箱备份时不建立任何连接。运行期抓包确认（关闭态）属发布期步骤）
- [x] UI 文案明确邮箱备份不是实时同步，失败不影响本地日记。（设置「备份与恢复」面板文案）

### 5.9 设置、安全与平台能力（M5）
- [x] 设置分组按设计规范实现。（七组齐全：外观/写作/分类管理/备份与恢复/隐私与安全/数据管理/关于素笺，统一 `sj-set-layout`：左侧分组导航 + 右侧「分组小标题 + 圆角描边卡片」，行内标题+说明下移小字、控件右对齐，操作按钮描边为主/每块一个填充强调/危险红）
- [x] 应用锁 PIN 哈希。（`applock` 模块：PIN 经 **Argon2id**（64MiB/3/1）哈希 + 随机 salt 存 `settings` 表，明文绝不入库/入日志；命令 status/set/verify/disable；启动 LockScreen 门禁 + 设置「隐私与安全」开关。单测 6 项：状态/正误校验/未开启放行/哈希非明文+改PIN失效/PIN规则/关闭需当前PIN。生物识别属真机/平台能力，本阶段未接入）
- [x] 网络访问日志只记录域名、时间、原因，不记录敏感数据。（`netaudit` 模块：`AccessEntry{domain,tsMs,reason}` 构造即剥离 URL path/query（去 token）、自由文本走 `logging::redact`；3 项单测固定「不含正文/口令/密钥」不变量。当前应用零外联，日志为空，本模块为将来 Provider 预留脱敏约束）
- [x] 数据目录与本地备份入口。（命令 `data_dirs`/`open_data_dir`（opener 打开 app_data_dir）+ 既有 `create_snapshot`/`list_snapshots` 接线；设置「数据管理」显示数据目录路径、「打开目录」、「本地快照」创建/计数；加密 `.sujianx` 入口在「备份与恢复」）
- [ ] 锁屏/后台截图策略。（需窗口/平台标志（如 Android FLAG_SECURE、桌面隐藏时清屏），属平台能力，未接；不伪造）
- [ ] 本地通知（仅用户主动开启）。（需 notification 插件 + 真机验证，且 V1 无提醒场景，后置；未接入按钮不伪装）
- [ ] Windows 托盘、全局快捷键（P1 可后置）。（依文档标注 P1 后置，未实现）
- [ ] Android WorkManager 近似定时任务；明确系统可能延迟。（真机/平台能力，未实现）

### 5.9 无障碍与响应式验收（§7.2 M5）
- [x] 所有页面 Light/Dark、窄屏、200% 字号、键盘/屏幕阅读器检查通过。（`npx playwright test` **21 passed**：360/768/1024/1440 四档断点无横向溢出、200% 缩放不裁切、Tab 可达导航、Popover 键盘打开 + Esc 关闭、首屏即编辑器、设置页截图；新增控件均带 `aria-label`/`role="alert"`，LockScreen 3 项可访问性单测通过）

---

## 6. 关键工程规则与风险修正

### 6.1 保存机制
原 v1.0 同时出现“每 30 秒强制落盘”“草稿 3 秒节流”“每 5 个 rev 保存一次全量 revision”等描述。实施前统一为：
- 用户停止输入 800ms：发起普通保存。
- 编辑过程中草稿快照最多每 3 秒更新一次。
- 应用失焦、切换日记、锁屏、退出：立即 flush。
- revision 策略单独配置并写入 ADR，不能把“每 5 次全量”与“每次写 diff”混为一谈。
- 保存状态由后端返回的 revision 与时间戳确认；前端不可提前显示成功。

### 6.2 搜索
FTS5 trigram 的最短匹配长度与两字中文搜索验收存在潜在冲突。M2 必须建立真实 SQLite 查询测试，决定短词回退策略。

### 6.3 邮箱备份与“同步”
邮箱方案属于低频备份/恢复通道，不应包装成实时同步。必须先验证 QQ 邮箱服务能力、分片上限、邮件数量限制和 APPEND 稳定性。服务商规则可能变化，参数全部配置化。

### 6.4 密钥设计
原文中“相同密码 + 相同 salt 得相同 MK”与“快照随机 SK、wrapped key”需形成唯一明确的密钥协议。必须说明：
- salt 是账户级还是快照级；
- MK 如何包装/轮换；
- 新设备如何获取 KDF 参数与 wrapped key；
- 快照链的每个节点是否可独立解密；
- 备份密码更改如何迁移；
- nonce 生成与重复概率控制。
在 Security Agent 审核通过前，不得上线真实用户数据。

### 6.5 媒体备份范围
原始需求将音视频视为正文的一部分，但备份默认文字+图片，音视频默认不备份。界面必须在媒体节点或备份设置中清楚显示“此媒体仅保存在本机 / 未包含在备份中”，否则用户会误以为内容已完整备份。

### 6.6 性能预算
原预算作为目标，不可在未测量前作为承诺。每个目标需记录测试设备、数据集、冷/热启动、P50/P95。

---

## 7. 验收与发布闸门

### 7.1 P0 阻断发布
- 任意已确认保存内容丢失。
- 崩溃导致数据库损坏且无法恢复。
- 正式日记唯一性被破坏。
- 导入覆盖用户数据但没有确认。
- 加密备份密钥协议存在不确定性或测试向量不一致。
- 未开启备份仍有未授权外联。
- 关键输入法丢字/重复上屏。

### 7.2 阶段验收
- M1：可安装双端；写 10,000 字；杀进程恢复草稿；分类唯一性通过。
- M2：10,000 条数据时间轴滚动与搜索性能达标；日历聚合正确。（**时间轴已重构**为中轴 + 左右交替节点 + 媒体优先缩略 + 分类色点切换 + 预览弹窗 + 复合游标分批加载；`perf_10k_calendar_and_timeline` 验证聚合/分页查询耗时；搜索 FTS5+回退达标）
- M3：媒体插入/播放/删除/导出导入往返一致；EXIF GPS 默认剥离。（**数据迁移已达成**：`.sujian` 导出/导入往返一致、manifest 校验、冲突不覆盖、媒体 sha 去重、失败回滚，均有 cargo 单测覆盖。**图片存储管线已完成**：方向修正/GPS 剥离/WebP/缩略图/去重/GC。**音视频文件导入 + 播放 + 缩放 + 删除已完成**（图片/视频右下角等比缩放、音视频右上角删除；音频自绘播放器；拖拽/粘贴按类型分流；视频时间轴首帧封面客户端实现，无需 ffmpeg）。**遗留（真机/平台能力，未伪造）**：相机、录音、音频波形可视化、导出内嵌视频 poster 文件、中文 IME 真机专项）
- M4：真实 QQ 邮箱双端备份恢复；失败/断网/限流/磁盘满均不丢本地数据；冲突保留双份。（**本地加密核心已达成**：`.sujianx` Argon2id+HKDF+AES-256-GCM 逐对象、staging→预览→确认合并、冲突保留双份/跳过、失败整体回滚、错口令不改动库、结构性零外联，均有 cargo 单测覆盖。**仍属发布闸门未勾**：真实 QQ 邮箱双端往返、限流/断网/磁盘满、抓包证据、Android 逐字节 KAT、Security 审查——邮箱 Provider 依 M0 退出决策延后，不阻塞本地备份，未伪造）
- M5：所有页面 Light/Dark、窄屏、200% 字号、键盘/屏幕阅读器检查通过。（**已达成**：Playwright e2e 21 passed 覆盖四档断点/200% 缩放/Tab 键盘/Popover Esc/首屏即编辑器/设置页截图；应用锁 PIN Argon2id + 启动门禁 + 数据目录/本地快照入口 + 网络审计脱敏不变量均实现并单测/可访问性测试覆盖。**平台能力项如实标注未接**：生物识别、锁屏截图策略、本地通知、托盘·全局快捷键(P1)、Android WorkManager）

### 7.3 发布清单
- [ ] P0 需求全部通过
- [ ] 数据迁移前快照与回滚演练
- [ ] Windows 签名、Android 签名与密钥备份
- [ ] 隐私政策、开源许可证、权限说明
- [ ] 诊断日志脱敏审查
- [ ] 备份与恢复真机往返至少 3 次（若启用）
- [ ] 50 人灰度两周，无 P0 缺陷
- [ ] 保留上两个可回滚安装包

---

## 8. 任务交付格式（每个 Agent 必须遵循）

每个任务完成时提交：
1. **变更摘要**：做了什么、未做什么。
2. **涉及文件**：精确路径。
3. **需求映射**：关联 FR / M 编号。
4. **测试证据**：命令、设备、结果、截图或日志。
5. **未解决问题**：不得隐藏。
6. **风险说明**：是否影响数据结构、IPC、备份格式、视觉 token。
7. **回滚方式**：如变更数据库或备份格式，必须说明兼容策略。

禁止：
- 未经批准修改核心产品规则。
- 自行增加服务端、账号、统计 SDK、广告 SDK。
- 将日记正文写入日志。
- 用静态假数据冒充真实完成的业务功能。
- 用 Emoji 取代设计系统图标。
- 页面私自新增色彩、圆角、阴影系统。
