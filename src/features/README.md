# src/features

按业务域组织功能模块，每个模块自带 components / hooks / service / 类型，跨模块通过
`src/ipc` 契约通信，不互相 import 内部实现。

规划中的模块（对应实施计划）：

| 目录          | 说明                                                            | 里程碑 |
| ------------- | --------------------------------------------------------------- | ------ |
| `editor/`     | 写作内核：ProseMirror Schema、工具栏、自动保存、IME             | M1     |
| `entries/`    | 日记领域：`entry_get_or_create(date, category)`、唯一性、回收站 | M1–M2  |
| `categories/` | 分类管理与迁移                                                  | M2     |
| `timeline/`   | 时间轴（分组、虚拟滚动、媒体封面优先级）                        | M2     |
| `calendar/`   | 日历月视图与当日详情                                            | M2     |
| `search/`     | 全文检索（FTS5）与筛选                                          | M2     |
| `media/`      | 图片 / 音频 / 视频节点与媒体 GC                                 | M3     |
| `backup/`     | 加密备份与恢复（Argon2id + AES-GCM，邮箱 Provider）             | M4     |
| `settings/`   | 外观 / 写作 / 分类 / 备份 / 安全 / 数据 / 关于                  | M1–M5  |

> 底座阶段这些目录尚未创建具体代码；实现时先建 `index.ts` 暴露公共 API，
> 业务页面不得直接触碰 SQLite 或 Tauri IPC 原始接口。
