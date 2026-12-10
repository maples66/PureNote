//! 媒体存储与处理（M3 §5.6）。
//!
//! 内容寻址（SHA-256）去重；图片按 EXIF 方向修正、重编码 WebP（丢弃 EXIF/GPS）、
//! 缩放 ≤2048 主图 + 256/1024 缩略图；正文节点只引用 mediaId；删除走撤销窗口后 GC。
//! EXIF 方向用自写 JPEG/TIFF 解析（不引 exif crate）。相机/录音/视频 poster 属真机能力。

use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};

use crate::error::AppError;
use crate::time;

pub const MAX_EDGE: u32 = 2048;
pub const THUMB_SMALL: u32 = 256;
pub const THUMB_LARGE: u32 = 1024;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaAsset {
    pub id: String,
    pub sha256: String,
    pub kind: String,
    pub mime: String,
    /// 绝对路径（存储层）。不暴露给 WebView（会泄露应用数据目录）。
    pub path: String,
    /// 供前端 `convertFileSrc` 使用的媒体目录内文件名（相对、可安全用于 asset 协议）。
    pub url: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub bytes: i64,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// 内容寻址写入；返回 (sha, 路径, 本次是否新建)。
fn store_bytes_new(
    dir: &Path,
    bytes: &[u8],
    ext: &str,
) -> Result<(String, PathBuf, bool), AppError> {
    fs::create_dir_all(dir).map_err(|e| AppError::Internal(format!("mkdir media: {e}")))?;
    let sha = sha256_hex(bytes);
    let path = dir.join(format!("{sha}.{ext}"));
    let created = !path.exists();
    if created {
        fs::write(&path, bytes).map_err(|e| AppError::Internal(format!("write media: {e}")))?;
    }
    Ok((sha, path, created))
}

// ---------- EXIF 方向（自写 JPEG/TIFF 解析） ----------

/// 从 JPEG 的 APP1/Exif/TIFF IFD0 读取 Orientation（1..8）；非 JPEG 或无则 None。
pub fn jpeg_orientation(bytes: &[u8]) -> Option<u32> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }
    let mut i = 2usize;
    while i + 4 <= bytes.len() {
        if bytes[i] != 0xFF {
            i += 1;
            continue;
        }
        let marker = bytes[i + 1];
        if marker == 0x01 || (0xD0..=0xD9).contains(&marker) {
            i += 2;
            continue;
        }
        if marker == 0xDA {
            break; // StartOfScan：之后不再有元数据段
        }
        let len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
        if len < 2 {
            break;
        }
        let seg_end = i + 2 + len;
        if seg_end > bytes.len() {
            break;
        }
        if marker == 0xE1 {
            let seg = &bytes[i + 4..seg_end];
            if seg.len() >= 6 && &seg[..6] == b"Exif\0\0" {
                if let Some(o) = tiff_orientation(&seg[6..]) {
                    return Some(o);
                }
            }
        }
        i = seg_end;
    }
    None
}

/// 解析 TIFF（小端 II / 大端 MM），在 IFD0 找 tag 0x0112。
fn tiff_orientation(t: &[u8]) -> Option<u32> {
    if t.len() < 8 {
        return None;
    }
    let le = match (t[0], t[1]) {
        (b'I', b'I') => true,
        (b'M', b'M') => false,
        _ => return None,
    };
    let u16 = |o: usize| -> Option<u32> {
        let a = *t.get(o)? as u32;
        let b = *t.get(o + 1)? as u32;
        Some(if le { (b << 8) | a } else { (a << 8) | b })
    };
    let u32le = |o: usize| -> Option<usize> {
        let b = [*t.get(o)?, *t.get(o + 1)?, *t.get(o + 2)?, *t.get(o + 3)?];
        Some(if le {
            u32::from_le_bytes(b) as usize
        } else {
            u32::from_be_bytes(b) as usize
        })
    };
    let ifd0 = u32le(4)?;
    let count = u16(ifd0)? as usize;
    let mut e = ifd0 + 2;
    for _ in 0..count {
        if e + 12 > t.len() {
            break;
        }
        let tag = u16(e)?;
        if tag == 0x0112 {
            return u16(e + 8); // SHORT 存于值字段前 2 字节
        }
        e += 12;
    }
    None
}

fn apply_orientation(img: image::DynamicImage, o: u32) -> image::DynamicImage {
    match o {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

pub struct ProcessedImage {
    pub main: Vec<u8>,
    pub thumb_small: Vec<u8>,
    pub thumb_large: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

fn encode_webp(img: &image::DynamicImage) -> Result<Vec<u8>, AppError> {
    let rgba = img.to_rgba8();
    let mut buf = Vec::new();
    image::DynamicImage::ImageRgba8(rgba)
        .write_to(&mut Cursor::new(&mut buf), image::ImageFormat::WebP)
        .map_err(|e| AppError::Internal(format!("webp encode: {e}")))?;
    Ok(buf)
}

/// 解码 → 方向修正 → 缩放 ≤2048 → 主图 + 256/1024 缩略图（WebP，丢弃 EXIF/GPS）。
pub fn process_image(bytes: &[u8]) -> Result<ProcessedImage, AppError> {
    let decoded = image::load_from_memory(bytes)
        .map_err(|e| AppError::Internal(format!("无法解码图片: {e}")))?;
    let oriented = apply_orientation(decoded, jpeg_orientation(bytes).unwrap_or(1));
    let w = oriented.width();
    let h = oriented.height();
    let scale = (MAX_EDGE as f32 / w.max(h) as f32).min(1.0);
    let main = if scale < 1.0 {
        oriented.resize_exact(
            (w as f32 * scale).round().max(1.0) as u32,
            (h as f32 * scale).round().max(1.0) as u32,
            image::imageops::FilterType::Lanczos3,
        )
    } else {
        oriented
    };
    let mw = main.width();
    let mh = main.height();
    let ts = main.resize(
        THUMB_SMALL,
        THUMB_SMALL,
        image::imageops::FilterType::Lanczos3,
    );
    let tl = main.resize(
        THUMB_LARGE,
        THUMB_LARGE,
        image::imageops::FilterType::Lanczos3,
    );
    Ok(ProcessedImage {
        main: encode_webp(&main)?,
        thumb_small: encode_webp(&ts)?,
        thumb_large: encode_webp(&tl)?,
        width: mw,
        height: mh,
    })
}

/// M3：从已入库的图片主文件（WebP）按 `sha` 重新生成 256/1024 缩略图 sidecar。
/// 用于导入恢复：主图字节已是规范化 WebP，直接缩放即可，避免重复归一化改变 sha。
pub fn write_sidecars_from_main(dir: &Path, sha: &str, main: &[u8]) -> Result<(), AppError> {
    let decoded = image::load_from_memory(main)
        .map_err(|e| AppError::Internal(format!("解码主图失败: {e}")))?;
    let ts = decoded.resize(
        THUMB_SMALL,
        THUMB_SMALL,
        image::imageops::FilterType::Lanczos3,
    );
    let tl = decoded.resize(
        THUMB_LARGE,
        THUMB_LARGE,
        image::imageops::FilterType::Lanczos3,
    );
    let ts_path = dir.join(format!("{sha}.t256.webp"));
    if !ts_path.exists() {
        fs::write(&ts_path, encode_webp(&ts)?)
            .map_err(|e| AppError::Internal(format!("thumb: {e}")))?;
    }
    let tl_path = dir.join(format!("{sha}.t1024.webp"));
    if !tl_path.exists() {
        fs::write(&tl_path, encode_webp(&tl)?)
            .map_err(|e| AppError::Internal(format!("thumb: {e}")))?;
    }
    Ok(())
}

fn row_to_asset(r: &rusqlite::Row) -> rusqlite::Result<MediaAsset> {
    let path: String = r.get("path")?;
    let url = Path::new(&path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();
    Ok(MediaAsset {
        id: r.get("id")?,
        sha256: r.get("sha256")?,
        kind: r.get("kind")?,
        mime: r.get("mime")?,
        path,
        url,
        width: r.get("width")?,
        height: r.get("height")?,
        bytes: r.get("bytes")?,
    })
}

const ASSET_COLS: &str = "id, sha256, kind, mime, path, width, height, bytes";

/// 导入图片：处理 + 内容寻址落盘（主图/缩略图）+ 去重入库。失败时回滚本次新建的文件。
pub fn import_image(conn: &Connection, dir: &Path, bytes: &[u8]) -> Result<MediaAsset, AppError> {
    let proc = process_image(bytes)?;
    let mut created: Vec<PathBuf> = Vec::new();
    let (sha, main_path, c1) = store_bytes_new(dir, &proc.main, "webp")?;
    if c1 {
        created.push(main_path.clone());
    }
    // 缩略图以主图 sha 命名（同一资源的 sidecar，随主图同 GC、同孤儿判定）。
    let ts_path = dir.join(format!("{sha}.t256.webp"));
    if !ts_path.exists() {
        fs::write(&ts_path, &proc.thumb_small)
            .map_err(|e| AppError::Internal(format!("write thumb: {e}")))?;
        created.push(ts_path);
    }
    let tl_path = dir.join(format!("{sha}.t1024.webp"));
    if !tl_path.exists() {
        fs::write(&tl_path, &proc.thumb_large)
            .map_err(|e| AppError::Internal(format!("write thumb: {e}")))?;
        created.push(tl_path);
    }

    if let Ok(existing) = conn.query_row(
        &format!("SELECT {ASSET_COLS} FROM media_assets WHERE sha256=?1"),
        params![sha],
        row_to_asset,
    ) {
        return Ok(existing);
    }

    let id = uuid::Uuid::new_v4().simple().to_string();
    let res = conn.execute(
        "INSERT INTO media_assets(id,sha256,kind,mime,path,width,height,bytes,in_backup,created_at)
         VALUES (?1,?2,'image','image/webp',?3,?4,?5,?6,0,?7)",
        params![
            id,
            sha,
            main_path.to_string_lossy(),
            proc.width as i64,
            proc.height as i64,
            proc.main.len() as i64,
            time::now_ms()
        ],
    );
    if let Err(e) = res {
        // 回滚：删除本次新建的文件，避免孤儿
        for p in &created {
            let _ = fs::remove_file(p);
        }
        return Err(AppError::Internal(format!("insert asset: {e}")));
    }
    get_asset(conn, &id)
}

/// 导入音频/视频：按原样内容寻址存储（不转码），同 sha 去重；`ext` 为已净化的扩展名。
/// 图片走 `import_image`（含方向/EXIF/缩放）。此处不做录音/波形/poster（真机/平台能力）。
pub fn import_media(
    conn: &Connection,
    dir: &Path,
    bytes: &[u8],
    kind: &str,
    ext: &str,
    mime: &str,
) -> Result<MediaAsset, AppError> {
    if !matches!(kind, "audio" | "video") {
        return Err(AppError::Validation("不支持的媒体类型"));
    }
    let (sha, path, created) = store_bytes_new(dir, bytes, ext)?;
    if let Ok(existing) = conn.query_row(
        &format!("SELECT {ASSET_COLS} FROM media_assets WHERE sha256=?1"),
        params![sha],
        row_to_asset,
    ) {
        return Ok(existing);
    }
    let id = uuid::Uuid::new_v4().simple().to_string();
    let res = conn.execute(
        "INSERT INTO media_assets(id,sha256,kind,mime,path,width,height,bytes,in_backup,created_at)
         VALUES (?1,?2,?3,?4,?5,NULL,NULL,?6,0,?7)",
        params![
            id,
            sha,
            kind,
            mime,
            path.to_string_lossy(),
            bytes.len() as i64,
            time::now_ms()
        ],
    );
    if let Err(e) = res {
        if created {
            let _ = fs::remove_file(&path);
        }
        return Err(AppError::Internal(format!("insert asset: {e}")));
    }
    get_asset(conn, &id)
}

pub fn get_asset(conn: &Connection, id: &str) -> Result<MediaAsset, AppError> {
    conn.query_row(
        &format!("SELECT {ASSET_COLS} FROM media_assets WHERE id=?1"),
        params![id],
        row_to_asset,
    )
    .map_err(|_| AppError::NotFound {
        what: "media asset",
    })
}

pub fn link_entry_media(conn: &Connection, entry_id: &str, media_id: &str) -> Result<(), AppError> {
    conn.execute(
        "INSERT OR IGNORE INTO entry_media(entry_id, media_id) VALUES (?1, ?2)",
        params![entry_id, media_id],
    )
    .map_err(|e| AppError::Internal(format!("link media: {e}")))?;
    Ok(())
}

pub fn mark_deleted(conn: &Connection, media_id: &str) -> Result<(), AppError> {
    let n = conn
        .execute(
            "UPDATE media_assets SET removed_at=?2 WHERE id=?1 AND removed_at IS NULL",
            params![media_id, time::now_ms()],
        )
        .map_err(|e| AppError::Internal(format!("mark deleted: {e}")))?;
    if n == 0 {
        return Err(AppError::NotFound {
            what: "media asset",
        });
    }
    Ok(())
}

pub fn restore(conn: &Connection, media_id: &str) -> Result<(), AppError> {
    conn.execute(
        "UPDATE media_assets SET removed_at=NULL WHERE id=?1",
        params![media_id],
    )
    .map_err(|e| AppError::Internal(format!("restore media: {e}")))?;
    Ok(())
}

/// 回收：删除超撤销窗口且已标记删除的资源（物理删文件 + 行）。
pub fn gc(conn: &Connection, now_ms: i64, undo_window_ms: i64) -> Result<usize, AppError> {
    let cutoff = now_ms - undo_window_ms;
    let ids: Vec<(String, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT id, path FROM media_assets WHERE removed_at IS NOT NULL AND removed_at <= ?1",
            )
            .map_err(|e| AppError::Internal(format!("gc query: {e}")))?;
        let rows = stmt
            .query_map(params![cutoff], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| AppError::Internal(format!("gc map: {e}")))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| AppError::Internal(format!("gc collect: {e}")))?
    };
    let mut removed = 0usize;
    for (id, path) in &ids {
        let p = Path::new(path);
        let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        let _ = fs::remove_file(p);
        if !stem.is_empty() {
            let _ = fs::remove_file(p.with_file_name(format!("{stem}.t256.webp")));
            let _ = fs::remove_file(p.with_file_name(format!("{stem}.t1024.webp")));
        }
        conn.execute("DELETE FROM entry_media WHERE media_id=?1", params![id])
            .map_err(|e| AppError::Internal(format!("gc unlink: {e}")))?;
        conn.execute("DELETE FROM media_assets WHERE id=?1", params![id])
            .map_err(|e| AppError::Internal(format!("gc delete: {e}")))?;
        removed += 1;
    }
    Ok(removed)
}

/// 孤儿清扫：删除媒体目录里"有文件、无 DB 记录"的主图/缩略图（崩溃/回滚遗漏兜底）。
pub fn sweep_orphans(conn: &Connection, dir: &Path) -> Result<usize, AppError> {
    if !dir.exists() {
        return Ok(0);
    }
    let known: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT sha256 FROM media_assets")
            .map_err(|e| AppError::Internal(format!("sweep query: {e}")))?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| AppError::Internal(format!("sweep map: {e}")))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| AppError::Internal(format!("sweep collect: {e}")))?
    };
    let mut removed = 0usize;
    for entry in fs::read_dir(dir).map_err(|e| AppError::Internal(format!("sweep readdir: {e}")))? {
        let path = entry
            .map_err(|e| AppError::Internal(format!("sweep entry: {e}")))?
            .path();
        if !path.is_file() {
            continue;
        }
        let name = match path.file_name().and_then(|s| s.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };
        // 文件名形如 <sha>.webp / <sha>.t256.webp / <sha>.t1024.webp
        let sha = name.split('.').next().unwrap_or("").to_string();
        if sha.len() == 64 && !known.contains(&sha) {
            let _ = fs::remove_file(&path);
            removed += 1;
        }
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        migrations::migrate(&c).unwrap();
        c
    }

    fn png(w: u32, h: u32) -> Vec<u8> {
        let img = image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            w,
            h,
            image::Rgba([200, 120, 80, 255]),
        ));
        let mut buf = Vec::new();
        img.write_to(&mut Cursor::new(&mut buf), image::ImageFormat::Png)
            .unwrap();
        buf
    }

    /// 构造一个带 APP1/Exif/TIFF 的最小 JPEG 头，Orientation=6。
    fn jpeg_with_orientation(o: u8) -> Vec<u8> {
        let mut b: Vec<u8> = vec![0xFF, 0xD8]; // SOI
                                               // TIFF (little-endian): II 2A00, ifd0@8
        let mut tiff: Vec<u8> = vec![b'I', b'I', 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00];
        tiff.extend_from_slice(&[0x01, 0x00]); // count=1
        tiff.extend_from_slice(&[0x12, 0x01]); // tag 0x0112
        tiff.extend_from_slice(&[0x03, 0x00]); // type SHORT
        tiff.extend_from_slice(&[0x01, 0x00, 0x00, 0x00]); // count
        tiff.extend_from_slice(&[o, 0x00, 0x00, 0x00]); // value
        tiff.extend_from_slice(&[0x00, 0x00, 0x00, 0x00]); // next ifd
        let mut seg: Vec<u8> = b"Exif\0\0".to_vec();
        seg.extend_from_slice(&tiff);
        let len = (seg.len() + 2) as u16;
        b.push(0xFF);
        b.push(0xE1);
        b.extend_from_slice(&len.to_be_bytes());
        b.extend_from_slice(&seg);
        b.push(0xFF);
        b.push(0xDA); // SOS
        b
    }

    #[test]
    fn write_sidecars_from_main_creates_thumbnails() {
        let dir = std::env::temp_dir().join(format!("purenote-sidecar-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let sha = "a".repeat(64);
        // 主文件为可解码图像字节；sidecar 应按 <sha>.t256.webp / .t1024.webp 落盘。
        write_sidecars_from_main(&dir, &sha, &png(120, 80)).unwrap();
        assert!(dir.join(format!("{sha}.t256.webp")).exists());
        assert!(dir.join(format!("{sha}.t1024.webp")).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn jpeg_orientation_parses_exif() {
        assert_eq!(jpeg_orientation(&jpeg_with_orientation(6)), Some(6));
        assert_eq!(jpeg_orientation(&jpeg_with_orientation(1)), Some(1));
        assert_eq!(jpeg_orientation(&png(8, 8)), None); // 非 JPEG
    }

    #[test]
    fn process_image_resizes_and_strips_exif() {
        let out = process_image(&png(3000, 1000)).unwrap();
        assert_eq!(out.width, 2048);
        assert_eq!(out.height, 683);
        assert!(image::load_from_memory(&out.main).is_ok());
    }

    #[test]
    fn import_dedupes_by_sha() {
        let c = conn();
        let dir = std::env::temp_dir().join(format!("purenote-media-{}", std::process::id()));
        let img = png(640, 480);
        let a1 = import_image(&c, &dir, &img).unwrap();
        let a2 = import_image(&c, &dir, &img).unwrap();
        assert_eq!(a1.id, a2.id);
        assert_eq!(a1.width, Some(640));
        // url 为媒体目录内文件名（供前端 asset 协议），不含绝对路径。
        assert!(a1.url.ends_with(".webp"));
        assert!(!a1.url.contains('/') && !a1.url.contains('\\'));
        let count: i64 = c
            .query_row("SELECT COUNT(*) FROM media_assets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn import_media_stores_audio_video_and_dedupes() {
        let c = conn();
        let dir = std::env::temp_dir().join(format!("purenote-av-{}", std::process::id()));
        let bytes = b"fake-mp4-bytes-1234".to_vec();
        let a1 = import_media(&c, &dir, &bytes, "video", "mp4", "video/mp4").unwrap();
        assert_eq!(a1.kind, "video");
        assert_eq!(a1.width, None);
        assert_eq!(a1.bytes as usize, bytes.len());
        assert!(a1.url.ends_with(".mp4"));
        assert!(PathBuf::from(&a1.path).exists());
        // 同内容再导入：按 sha 复用，不新增行、不重复落盘。
        let a2 = import_media(&c, &dir, &bytes, "video", "mp4", "video/mp4").unwrap();
        assert_eq!(a1.id, a2.id);
        let count: i64 = c
            .query_row("SELECT COUNT(*) FROM media_assets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        // 非法类型拒绝。
        assert!(import_media(&c, &dir, &bytes, "image", "png", "image/png").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn gc_respects_undo_window() {
        let c = conn();
        let dir = std::env::temp_dir().join(format!("purenote-gc-{}", std::process::id()));
        let a = import_image(&c, &dir, &png(320, 240)).unwrap();
        let file = PathBuf::from(&a.path);
        assert!(file.exists());
        mark_deleted(&c, &a.id).unwrap();
        assert_eq!(gc(&c, time::now_ms(), 30 * 24 * 3600 * 1000).unwrap(), 0);
        assert!(file.exists());
        let future = time::now_ms() + 31 * 24 * 3600 * 1000;
        assert_eq!(gc(&c, future, 30 * 24 * 3600 * 1000).unwrap(), 1);
        assert!(!file.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sweep_orphans_removes_untracked_files() {
        let c = conn();
        let dir = std::env::temp_dir().join(format!("purenote-orphan-{}", std::process::id()));
        let a = import_image(&c, &dir, &png(200, 200)).unwrap();
        let tracked = PathBuf::from(&a.path);
        // 造一个孤儿文件（合法 sha 命名，但 DB 无记录）
        let orphan = dir.join(format!("{}.webp", "a".repeat(64)));
        fs::write(&orphan, b"x").unwrap();
        let removed = sweep_orphans(&c, &dir).unwrap();
        assert_eq!(removed, 1);
        assert!(!orphan.exists());
        assert!(tracked.exists()); // 已记录的保留
        let _ = fs::remove_dir_all(&dir);
    }
}
