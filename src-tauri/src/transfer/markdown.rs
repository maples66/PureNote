//! ProseMirror 文档 JSON（`entries.body_json`）→ Markdown / 纯文本。
//!
//! 用于 §5.7「Markdown / TXT 单篇导出」。转换只读结构，绝不改动原始 JSON。
//! 媒体节点只引用 `mediaId`；调用方提供 `mediaId → 展示文件名` 映射，
//! 缺映射时退化为占位（不伪造文件路径），保持「二进制与正文分离」契约。

use serde_json::Value;

use crate::error::AppError;

/// 解析 `body_json` 字符串；非法 JSON 归为校验错误（不得静默丢内容）。
fn parse_doc(body_json: &str) -> Result<Value, AppError> {
    serde_json::from_str::<Value>(if body_json.trim().is_empty() {
        "{}"
    } else {
        body_json
    })
    .map_err(|e| AppError::ValidationMsg(format!("正文 JSON 无法解析: {e}")))
}

/// 转 Markdown。`media_names` 提供 mediaId → 文件名（可为空表）。
pub fn to_markdown(
    body_json: &str,
    media_names: &dyn Fn(&str) -> Option<String>,
) -> Result<String, AppError> {
    let doc = parse_doc(body_json)?;
    let mut out = String::new();
    render_blocks(&doc, media_names, &mut out)?;
    // 去掉首部多余空行并规范化结尾。
    let trimmed = out.trim_matches('\n').to_string();
    Ok(trimmed)
}

/// 转纯文本（尽量保留可读内容，剥离标记语法）。
pub fn to_plain_text(body_json: &str) -> Result<String, AppError> {
    let doc = parse_doc(body_json)?;
    let mut out = String::new();
    render_blocks_text(&doc, &mut out)?;
    Ok(out.trim_matches('\n').to_string())
}

fn children(node: &Value) -> &[Value] {
    node.get("content")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

fn attr_str<'a>(node: &'a Value, key: &str) -> Option<&'a str> {
    node.get("attrs")
        .and_then(|a| a.get(key))
        .and_then(Value::as_str)
}

// ---------- Markdown ----------

fn render_blocks(
    node: &Value,
    media: &dyn Fn(&str) -> Option<String>,
    out: &mut String,
) -> Result<(), AppError> {
    for block in children(node) {
        let ty = block.get("type").and_then(Value::as_str).unwrap_or("");
        match ty {
            "paragraph" => {
                let line = render_inline(block, media);
                out.push_str(&line);
                out.push_str("\n\n");
            }
            "heading" => {
                let level = block
                    .get("attrs")
                    .and_then(|a| a.get("level"))
                    .and_then(Value::as_i64)
                    .unwrap_or(1)
                    .clamp(1, 6);
                out.push_str(&"#".repeat(level as usize));
                out.push(' ');
                out.push_str(&render_inline(block, media));
                out.push_str("\n\n");
            }
            "blockquote" => {
                let mut inner = String::new();
                render_blocks(block, media, &mut inner)?;
                for line in inner.trim_end().lines() {
                    out.push_str("> ");
                    out.push_str(line);
                    out.push('\n');
                }
                out.push('\n');
            }
            "bullet_list" => {
                for item in children(block) {
                    let mut inner = String::new();
                    render_blocks(item, media, &mut inner)?;
                    let one = inner.trim();
                    out.push_str("- ");
                    out.push_str(one.replace('\n', " ").trim());
                    out.push('\n');
                }
                out.push('\n');
            }
            "ordered_list" => {
                let start = block
                    .get("attrs")
                    .and_then(|a| a.get("start"))
                    .and_then(Value::as_i64)
                    .unwrap_or(1);
                for (i, item) in children(block).iter().enumerate() {
                    let mut inner = String::new();
                    render_blocks(item, media, &mut inner)?;
                    let one = inner.trim();
                    out.push_str(&format!("{}. ", start + i as i64));
                    out.push_str(&one.replace('\n', " ").trim());
                    out.push('\n');
                }
                out.push('\n');
            }
            "list_item" => {
                // 直接落到父级列表处理；单独出现时按段落渲染。
                let mut inner = String::new();
                render_blocks(block, media, &mut inner)?;
                out.push_str(inner.trim());
                out.push('\n');
            }
            "code_block" => {
                let code = collect_text_literal(block);
                out.push_str("```\n");
                out.push_str(&code);
                if !code.ends_with('\n') {
                    out.push('\n');
                }
                out.push_str("```\n\n");
            }
            "horizontal_rule" => out.push_str("---\n\n"),
            "image" => {
                let alt = attr_str(block, "alt").unwrap_or("");
                let link = media_ref(block, media);
                out.push_str(&format!("![{alt}]({link})\n\n"));
            }
            "audio" => {
                let link = media_ref(block, media);
                out.push_str(&format!("🎵 音频: {link}\n\n"));
            }
            "video" => {
                let link = media_ref(block, media);
                out.push_str(&format!("🎬 视频: {link}\n\n"));
            }
            "hard_break" => out.push_str("  \n"),
            _ => {
                // 未知块：尝试递归渲染其内容，不静默丢弃。
                render_blocks(block, media, out)?;
            }
        }
    }
    Ok(())
}

/// 媒体节点 → 引用串。有 mediaId 时用映射出的文件名，否则退回 `src`，再无则占位。
fn media_ref(block: &Value, media: &dyn Fn(&str) -> Option<String>) -> String {
    if let Some(id) = attr_str(block, "mediaId") {
        if let Some(name) = media(id) {
            return name;
        }
    }
    match attr_str(block, "src") {
        Some(s) if !s.is_empty() => s.to_string(),
        _ => "media://missing".to_string(),
    }
}

/// 渲染行内节点（text 及其 marks），返回单行 Markdown 文本。
fn render_inline(node: &Value, media: &dyn Fn(&str) -> Option<String>) -> String {
    let mut s = String::new();
    for inline in children(node) {
        let ty = inline.get("type").and_then(Value::as_str).unwrap_or("");
        let piece = match ty {
            "text" => inline
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            "hard_break" => " ".to_string(),
            "image" => {
                let alt = attr_str(inline, "alt").unwrap_or("");
                format!("![{alt}]({})", media_ref(inline, media))
            }
            _ => String::new(),
        };
        if piece.is_empty() {
            continue;
        }
        s.push_str(&apply_marks(&piece, inline));
    }
    s
}

/// 依据 marks 包裹行内文本。嵌套顺序按语义稳定。
fn apply_marks(text: &str, inline: &Value) -> String {
    let marks = match inline.get("marks").and_then(Value::as_array) {
        Some(m) => m,
        None => return text.to_string(),
    };
    let mut out = text.to_string();
    let has = |name: &str| {
        marks
            .iter()
            .any(|m| m.get("type").and_then(Value::as_str) == Some(name))
    };
    if has("code") {
        out = format!("`{out}`");
    }
    if has("strong") {
        out = format!("**{out}**");
    }
    if has("em") {
        out = format!("*{out}*");
    }
    if has("strike") {
        out = format!("~~{out}~~");
    }
    if has("underline") {
        out = format!("<u>{out}</u>");
    }
    if has("highlight") {
        out = format!("<mark>{out}</mark>");
    }
    if let Some(link) = marks.iter().find_map(|m| {
        if m.get("type").and_then(Value::as_str) == Some("link") {
            m.get("attrs")
                .and_then(|a| a.get("href"))
                .and_then(Value::as_str)
        } else {
            None
        }
    }) {
        out = format!("[{out}]({link})");
    }
    out
}

fn collect_text_literal(node: &Value) -> String {
    let mut acc = String::new();
    for c in children(node) {
        if c.get("type").and_then(Value::as_str) == Some("text") {
            acc.push_str(c.get("text").and_then(Value::as_str).unwrap_or(""));
        }
    }
    acc
}

// ---------- 纯文本 ----------

fn render_blocks_text(node: &Value, out: &mut String) -> Result<(), AppError> {
    for block in children(node) {
        let ty = block.get("type").and_then(Value::as_str).unwrap_or("");
        match ty {
            "paragraph" | "list_item" => {
                out.push_str(&collect_text_literal(block));
                out.push('\n');
            }
            "heading" => {
                out.push_str(&collect_text_literal(block));
                out.push('\n');
            }
            "code_block" => {
                out.push_str(&collect_text_literal(block));
                out.push('\n');
            }
            "horizontal_rule" => out.push_str("\n-----------\n"),
            "image" => out.push_str(&format!("[图片]\n")),
            "audio" => out.push_str(&format!("[音频]\n")),
            "video" => out.push_str(&format!("[视频]\n")),
            _ => {
                render_blocks_text(block, out)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn map(id: &str) -> Option<String> {
        match id {
            "m1" => Some("deadbeef.webp".to_string()),
            _ => None,
        }
    }

    #[test]
    fn renders_marks_and_structure() {
        let doc = json!({
            "type": "doc",
            "content": [
                { "type": "heading", "attrs": {"level": 2}, "content": [{ "type": "text", "text": "标题" }] },
                { "type": "paragraph", "content": [
                    { "type": "text", "text": "加粗", "marks": [{ "type": "strong" }] },
                    { "type": "text", "text": "和" },
                    { "type": "text", "text": "链接", "marks": [{ "type": "link", "attrs": { "href": "https://a.b" } }] }
                ]},
                { "type": "bullet_list", "content": [
                    { "type": "list_item", "content": [ { "type": "paragraph", "content": [{ "type": "text", "text": "项一" }] } ] }
                ]}
            ]
        });
        let md = to_markdown(&doc.to_string(), &map).unwrap();
        assert!(md.contains("## 标题"));
        assert!(md.contains("**加粗**"));
        assert!(md.contains("[链接](https://a.b)"));
        assert!(md.contains("- 项一"));
    }

    #[test]
    fn media_uses_name_map_or_placeholder() {
        let with_id = json!({ "type": "doc", "content": [
            { "type": "image", "attrs": { "mediaId": "m1", "src": "" } } ] });
        let md = to_markdown(&with_id.to_string(), &map).unwrap();
        assert!(md.contains("![](deadbeef.webp)"), "{md}");

        let missing = json!({ "type": "doc", "content": [
            { "type": "image", "attrs": { "mediaId": "zz", "src": "" } } ] });
        let md2 = to_markdown(&missing.to_string(), &map).unwrap();
        assert!(md2.contains("media://missing"), "{md2}");
    }

    #[test]
    fn plain_text_strips_syntax() {
        let doc = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "你好", "marks": [{ "type": "strong" }] }] }
        ]});
        let txt = to_plain_text(&doc.to_string()).unwrap();
        assert_eq!(txt, "你好");
    }

    #[test]
    fn invalid_json_is_validation_error_not_silent() {
        assert!(matches!(
            to_markdown("not json", &map),
            Err(AppError::ValidationMsg(_))
        ));
    }

    #[test]
    fn empty_doc_is_empty_output() {
        assert_eq!(to_markdown("{}", &map).unwrap(), "");
        assert_eq!(to_plain_text("{}").unwrap(), "");
    }
}
