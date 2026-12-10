# ADR-002 · 加密备份密钥协议与 `.sujianx` 格式（M4 / §5.8）

- 状态：Proposed（本地加密核心已实现并单测；发布前需 Security Agent 审查 + Win/Android 逐字节 KAT + 抓包零外联，见 threat-model §8）
- 日期：2026-12-09
- 关联：实施计划 §5.8、§6.4；威胁模型 §4/§5/§8；ADR-001
- 决策者：Backup/Security Agent

## 背景与约束
- 本地优先；备份默认关闭；**内容离开设备前必须加密**；不自研密码学原语，只用经审查的标准实现。
- 备份通道（邮箱）**不可信**：假定服务商/传输路径可读取邮件正文与元数据 → 正文必须 AEAD 加密。
- 平台：Windows（已实现 + 单测）、Android（同一套纯 Rust 算法，需真机 KAT）。
- 恢复不得静默覆盖用户数据；失败不得损坏本地库。

## 决策

### 1. 算法选型（全部标准库，禁止自研）
- KDF：**Argon2id**（`argon2` crate，`Version::V0x13`）。参数版本化写入包头，默认 `m=64MiB(65536KiB), t=3, p=1, 输出 32B`。
- 派生：**HKDF-SHA256**（`hkdf` crate），域分隔 salt=`purenote.backup.mk.v1`，`info=purenote.backup.obj.v1:<objectId>`。
- AEAD：**AES-256-GCM**（`aes-gcm` crate，RustCrypto 经审查实现）。
- 熵源：`rand::OsRng`（salt 16B、SK 32B、每对象 nonce 12B、wrapped nonce 12B）。

### 2. 密钥协议（唯一权威，落实 §6.4）
- **账户级 salt**：随机 16B，**非每快照**，明文存包头（salt 不敏感）。口令变更 → 重派生 MK → 重包装历史各快照 SK（每快照自带 wrappedSK，可独立重包）。
- **MK（主密钥）** = `Argon2id(备份口令, accountSalt, kdfParams)`。不持久化，仅口令 + salt 即时派生。
- **SK（快照数据密钥）**：**每快照随机 32B**；只加密本快照对象。
- **WrappedSK** = `AES-256-GCM(key=MK, nonce, plaintext=SK, aad=snapshotId||v)`。新设备仅需「口令 + 包头 salt」即可 `Argon2id→MK→解出 SK`。
- **对象密钥** `K_obj = HKDF(SK, info=objectId)`，**每对象独立密钥**（含 data 对象与各媒体文件）。
- **对象密文** = `AES-256-GCM(K_obj, 随机 nonce, plaintext, aad=objectId||kind||v)`。
- **nonce 唯一性**：每对象随机 96-bit，绑定「SK 每快照不复用」→ 同 SK 下对象数远小于随机 nonce 碰撞安全上限；禁止计数器跨设备/跨快照复用。
- **口令遗忘**：无任何后门/找回路径；UI 明确告知。

### 3. `.sujianx` 容器格式
- ZIP（`zip` 纯 Rust deflate/stored）；成员：
  - `header.json`（明文）：`format="purenote.sujianx"`, `formatVersion`, `appVersion`, `dbVersion`, `exportedAt`, `snapshotId`, `kdf{alg,version,m,t,p,len}`, `accountSalt(b64)`, `wrappedSK{nonce(b64),ciphertext(b64)}`, `objects[]`。
  - `objects/<id>`：每对象**密文原样字节**（stored，不压缩；密文压缩无益）。`id` ∈ `data.json` 或媒体 `<name>`。
- `objects[]` 每项：`{id, kind(data|media), nonce(b64), ctSha256, ctBytes}`。
- **对象明文语义**：`data.json` = 与明文 `.sujian` 完全相同的 `BundleData`（分类/条目/媒体元数据/关联）；媒体对象 = 该 `<name>` 文件原始字节。**明文与加密共用同一 BundleData schema**（单一事实来源）。

### 4. 完整性与拒绝策略
- 恢复顺序：读 `header` → `Argon2id` 派生 MK → 解 wrappedSK 得 SK（口令错 → GCM 标签失败 → `VALIDATION`）→ 逐对象先校验 `ctSha256` 再 AEAD 解密（篡改/AAD 不符 → 失败）。
- 任一步失败即中止，**不进入合并**；不返回部分数据。

### 5. 恢复：staging → 预览 → 确认合并
- 解密出的对象先在**临时明文 `.sujian`**（staging，app_data_dir/staging，用完即删）中重组，复用 §5.7 的 `preview_import` 做差异预览（条目/分类/媒体计数 + 同槽冲突 + 缺失分类 + 媒体重复）。
- 用户确认策略后 `import_bundle` 合并：**单事务**、同 id 不覆盖、同槽冲突按 `skip`/`conflict`（保留可见副本）。失败整体回滚。
- 与「每日每分类唯一」一致：冲突不静默覆盖，符合 §7.1 P0。

### 6. 零外联（门控保证）
- `.sujianx` 为本地文件产物；邮箱 Provider 已实现，但**默认关闭即零外联**：所有传输入口第一步 `if !network_allowed(cfg) return Offline`。
- 邮箱 `BackupConfig` 默认 `{enabled:false, provider:"local"}`；`network_allowed(默认)==false` 有单测固定，**未开启绝不静默外联**。
- IMAP/SMTP 收发已实现（`imap`/`lettre`/`native-tls`，Sch­annel TLS）：APPEND/SEARCH/FETCH/删除 + SMTP 兜底、分片、保留策略、授权码存 keyring；纯逻辑（分片/主题/重组/保留/门控）有单测。**真实 QQ 邮箱双端往返、限流/断网/磁盘满、抓包证据属 M0-03 / §8 发布闸门，需用户填授权码自测，不据未验证行为声称已在真实用户启用。**

### 7. 日志脱敏
- 口令、MK/SK、日记正文、授权码一律不入日志（`logging::redact` 兜底；诊断包白名单）。
- `AppError` 动态明细仅入本地日志，IPC 文案固定（如解密失败统一「口令错误或数据已损坏」）。

## 备选方案
- ChaCha20-Poly1305 替代 AES-GCM：可选，但 AES-GCM 硬件加速更普遍；选 AES-GCM。
- XChaCha20（更大 nonce 降碰撞）：可行升级项；当前用 96-bit 随机 nonce + SK 不复用，安全边界内。若单快照对象数逼近上限，升级 XChaCha20 或分片换 SK。
- 整包单一密钥（非逐对象）：否（逐对象支持分片/去重/局部校验，贴合邮箱大小限制）。
- 引入 `age`/`openssl`：否（`openssl` 带 C 依赖跨平台重；纯 RustCrypto 更可控）。

## 影响
- 落地：`src-tauri/src/backup/`（mod.rs 加密核心 + provider.rs 传输门控桩）、`commands.rs`（create_backup / pick_restore_path / preview_restore / restore_backup）、前端 `ipc/*`、设置「备份与恢复」面板。
- 不改动数据库结构/迁移；`.sujianx` 与 `.sujian` 共用 BundleData。
- 发布前仍需：Security 审查、Win/Android 逐字节 KAT、抓包零外联证据（threat-model §8 未勾项）。
