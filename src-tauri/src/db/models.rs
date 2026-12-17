//! 领域模型与前端 DTO。字段以 camelCase 暴露给 TypeScript（见 `src/ipc/types.ts`）。

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub key: String,
    pub label: String,
    pub color: String,
    pub icon: String,
    pub sort_order: i64,
    pub is_system: bool,
    pub hidden: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    /// 本地日历日期 `YYYY-MM-DD`，不随时区迁移重算。
    pub entry_date: String,
    pub category_key: String,
    pub title: Option<String>,
    /// ProseMirror 文档 JSON（序列化为字符串保存）。
    pub body_json: String,
    pub word_count: i64,
    pub is_conflict: bool,
    pub deleted_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub revision: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub entry_id: String,
    pub entry_date: String,
    pub category_key: String,
    pub title: Option<String>,
    pub snippet: String,
    /// F7：是否为冲突副本（搜索里需标注，避免与正式日记混淆）。
    pub is_conflict: bool,
}

/// 搜索筛选（design-spec §5.4：日期范围、分类、媒体类型）。
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchFilter {
    pub category: Option<String>,
    /// 'image' | 'audio' | 'video' | 'any'
    pub media: Option<String>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
}

/// 搜索分页结果。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResultPage {
    pub hits: Vec<SearchHit>,
    pub has_more: bool,
}

/// 保存正文的入参。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveEntryInput {
    pub id: String,
    pub title: Option<String>,
    pub body_json: String,
    /// 由编辑器抽取的纯文本，用于全文检索与字数统计。
    pub plain_text: String,
    /// 乐观并发：前端持有的修订号；不匹配则返回 CONFLICT。
    pub expected_revision: Option<i64>,
}

/// 日历某日的分类色点（最多 3 个，其余并入 `extra`）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarDot {
    pub key: String,
    pub color: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarDay {
    pub date: String,
    pub dots: Vec<CalendarDot>,
    pub extra: u32,
    pub has_media: bool,
    /// 当日全部分类 key（不截断），用于分类筛选精确匹配日期。
    pub category_keys: Vec<String>,
    /// L12：当日条目摘要（最多 3 条），用于日历详情展示标题/首句/媒体数。
    pub entries: Vec<CalendarEntryBrief>,
}

/// 日历当日条目摘要。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEntryBrief {
    pub id: String,
    pub title: Option<String>,
    pub snippet: String,
    pub media_count: i64,
    /// 该条目所属分类（详情卡片色点/筛选）。
    pub category_key: String,
    pub category_color: String,
    /// 封面优先级 video>image>audio（与时光轴一致）。
    /// 'video' | 'image' | 'audio' | null
    pub cover_kind: Option<String>,
    /// 封面媒体主文件绝对路径（前端据此取 `<stem>.t256.webp` 缩略图）。
    pub cover_path: Option<String>,
    pub word_count: i64,
}

/// 某月写作统计（日历卡片底部统计条）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthStats {
    pub entries_count: i64,
    pub total_words: i64,
}

/// 时间轴条目（分页返回，前端按年/月分组）。封面优先级由查询计算。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineEntry {
    pub id: String,
    pub entry_date: String,
    /// F4 复合游标：条目创建时间戳，供前端分页稳定排序。
    pub created_at: i64,
    pub category_key: String,
    pub category_color: String,
    pub category_icon: String,
    pub title: Option<String>,
    pub snippet: String,
    pub media_count: i64,
    /// 'video' | 'image' | 'audio' | null
    pub cover_kind: Option<String>,
    /// M3：封面媒体的主文件绝对路径（前端据此取缩略图 `<stem>.t256.webp`）。
    pub cover_path: Option<String>,
}

/// 某天各分类的正式日记数量。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryCount {
    pub key: String,
    pub count: i64,
}

// ---------- 备忘录（移植自 qingji-desktop） ----------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Memo {
    pub id: String,
    pub title: Option<String>,
    /// ProseMirror 文档 JSON（字符串保存，复用日记编辑器内核）。
    pub body_json: String,
    pub plain_text: String,
    pub category_key: Option<String>,
    /// 子任务清单 JSON 字符串（[{id,text,done}]）。
    pub tasks_json: String,
    pub fav: bool,
    pub pin: bool,
    /// none|once|daily|workday|weekend|custom|monthly
    pub freq: String,
    pub fdays: Option<String>,
    pub fmdates: Option<String>,
    /// 提醒“时刻”（分钟 0..1439），周期任务据此算下次发生；单次截止用 deadline。
    pub ftime: Option<i64>,
    /// 提醒开关：关闭后仅按日期显示、无逾期状态。
    pub remind: bool,
    pub deadline: Option<i64>,
    pub done: bool,
    pub done_at: Option<i64>,
    pub revision: i64,
    pub deleted_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoCategory {
    pub key: String,
    pub label: String,
    pub color: String,
    pub sort_order: i64,
    pub hidden: bool,
}

/// 保存便签的入参（id 为空表示新建）。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMemoInput {
    pub id: Option<String>,
    pub title: Option<String>,
    pub body_json: String,
    pub plain_text: String,
    pub category_key: Option<String>,
    pub tasks_json: Option<String>,
    pub fav: Option<bool>,
    pub pin: Option<bool>,
    pub freq: Option<String>,
    pub fdays: Option<String>,
    pub fmdates: Option<String>,
    pub ftime: Option<i64>,
    pub remind: Option<bool>,
    pub deadline: Option<i64>,
    pub done: Option<bool>,
    pub expected_revision: Option<i64>,
}
