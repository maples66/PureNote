# ADR-001 · SQLite / Rust 数据绑定方案（M0-05）

- 状态：Accepted
- 日期：2026-12-09
- 关联：实施计划 §2 M0-05、§5.3；设计规范 §10（领域规则）
- 决策者：Core/Rust Agent

## 背景与约束
- 本地优先：SQLite 是首要且唯一权威数据源；未开启备份不得外联。
- 平台：Windows 10 21H2+（x64 首发，arm64 需 ARM64 C 工具链）、Android 8+（minSdk 26）。
- 领域规则：每天每分类唯一（正式日记）；正文 ProseMirror JSON；媒体二进制与正文分离；软删除 30 天；可导出。
- 无官方服务端、无账号。

## 决策

### 1. 驱动与 SQLite 来源
- 采用 **`rusqlite`**，启用 **`bundled`** 特性：从源码编译 SQLite，避免依赖系统 sqlite，保证 Windows/Android 行为与 FTS5/trigram 可用一致。
- 不采用 `sqlx`（异步 + 编译期校验对本应用单用户、短事务场景收益低、构建更重）；不采用 `tauri-plugin-sql`（把 SQL 暴露给前端，违反"UI 不直接碰 DB"的分层约束）。
- 版本：`rusqlite = 0.32`，`bundled`。SQLite 版本随 bundled 源码固定，快照/导出格式不依赖系统版本。

### 2. 连接与并发
- 桌面/移动均为**单用户、低并发**本地应用。采用**单连接 + `Mutex<Connection>`**，作为 Tauri 受管状态注入（`Connection: Send`，`Mutex` 满足 `Send+Sync`）。
- 不引入连接池（r2d2 等）：单写者模型下池化无收益，反而增加锁与可见性复杂度。
- PRAGMA：`foreign_keys=ON`、`journal_mode=WAL`（读写并发更好、崩溃更安全）。WAL 的 `-wal/-shm` 文件纳入备份/快照考虑。

### 3. 迁移机制
- 使用 `PRAGMA user_version` 作为唯一版本游标（不引入额外迁移表）。
- 迁移脚本按序编号；每条在**独立事务**中执行，成功后 `user_version = N`；失败 `ROLLBACK`，不推进版本。
- 迁移**幂等**、只前进不回退；破坏性变更（列改名/删表）必须提供向前兼容路径并在 ADR 记录。
- 内置分类在迁移到达 v1 后以 `INSERT OR IGNORE` 幂等种子。

### 4. 事务与写入原子性
- 所有多步写操作（保存正文+修订+FTS、分类迁移、软删/恢复、草稿 upsert）使用 `unchecked_transaction()`，异常回滚，绝不部分提交。
- 单条写（如 `entry_get_or_create` 的 INSERT）依赖 SQLite 原子性 + 唯一索引。
- 任何 IO 失败不得静默丢弃编辑内容：命令返回错误码，前端保留内存/草稿并可重试（设计规范 §5.1 保存失败态）。

### 5. 唯一性与冲突
- 正式日记唯一：`CREATE UNIQUE INDEX ux_entries_active ON entries(entry_date, category_key) WHERE deleted_at IS NULL AND is_conflict = 0`（部分唯一索引）。
- 冲突副本以 `is_conflict = 1` 落库，不受该索引约束，且对用户可见（设计规范 §10）。
- 乐观并发：`save_entry` 携带 `expected_revision`，不匹配返回 `CONFLICT`；保存成功后 `revision` 自增并回传，前端更新持有的修订号。

### 6. 时间规范
- 存储绝对时间用 **UTC 毫秒**（`INTEGER`）。
- `entry_date` 用**本地日历日期 `YYYY-MM-DD`**，不随时区迁移重算（设计规范 §10）。

### 7. 错误码契约（前后端共享）
- 后端 `AppError` 序列化为 `{ code, message }`；`code ∈ {NOT_FOUND, CONFLICT, VALIDATION, UNAUTHORIZED, OFFLINE, INTERNAL}`。
- `message` 为面向用户的安全文案；`INTERNAL` 不回显内部原因（内部原因仅本地脱敏日志）。
- 前端 `src/ipc/types.ts` 的 `ErrorCode` 与之逐一对应，改动需同步两端。

### 8. 全文检索
- `entries_fts` 为 FTS5 虚表，`tokenize='trigram'`。
- 已知限制：trigram 对**不足 3 字符**查询无法命中。策略：≥3 字符走 FTS；<3 字符或 FTS 空结果时**回退 `LIKE`**（含两字中文），保证命中（见 §5.5 实测）。
- `search_text` 冗余存于 `entries`，快照恢复后可从条目重建 FTS。

### 9. 数据目录与文件
- DB 路径：`app_data_dir()/sujian.db`；快照 `app_data_dir()/snapshots/`；媒体二进制独立目录（M3）。
- 快照用 `VACUUM INTO` 生成一致性副本；恢复先只读校验（integrity_check、user_version、规模）再合并（M4）。

### 10. 平台注意
- Windows arm64：bundled SQLite 的 C 交叉编译需「MSVC VC++ ARM64 生成工具」+ arm64 vcvars（机器前置，非代码问题）。
- Android：`aarch64-linux-android` 等目标 + NDK 编译 rusqlite；已验证 Rust→`.so` 编译，APK 打包依赖 Gradle/Maven 网络。

## 备选方案
- `sqlx` 异步：否（复杂度/构建）。
- `tauri-plugin-sql`：否（破坏分层、SQL 暴露前端）。
- 纯 JSON 文件存储：否（唯一性/检索/事务无法可靠保证）。

## 影响
- 已落地于 `src-tauri/src/db/`（migrations/repository/models/mod）与 `error.rs`。
- 后续 M3 媒体、M4 备份需沿用同一连接/事务/错误码约定。
