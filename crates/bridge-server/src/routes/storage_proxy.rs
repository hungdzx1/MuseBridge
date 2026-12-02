use crate::storage::StorageProvider;
use crate::AppState;
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use muse_shared::ErrorResponse;
use serde::Deserialize;
use std::sync::Arc;

#[derive(Debug, Default, Deserialize)]
pub struct LocalDownloadQuery {
    #[serde(default)]
    pub preview: Option<String>,
}

/// PUT /_storage/cloudinary/upload/{token}
/// Streams bytes directly to Cloudinary without storing them on BE disk.
pub async fn cloudinary_upload(
    State(state): State<Arc<AppState>>,
    Path(token): Path<String>,
    body: Bytes,
) -> impl IntoResponse {
    let StorageProvider::Cloudinary(ref cld) = state.storage else {
        return (
            StatusCode::NOT_FOUND,
            Json(ErrorResponse {
                error: "cloudinary storage is not active".to_string(),
            }),
        )
            .into_response();
    };

    let claims = match cld.verify_upload_token(&token) {
        Ok(c) => c,
        Err(msg) => {
            return (StatusCode::FORBIDDEN, Json(ErrorResponse { error: msg })).into_response();
        }
    };

    let actual_size = body.len() as u64;
    match cld
        .upload_bytes(&claims.key, &claims.content_type, body.to_vec())
        .await
    {
        Ok(secure_url) => {
            let _ = state.db.update_file_external_url(
                &claims.file_id,
                &secure_url,
                Some(actual_size),
            );
            (StatusCode::OK, Json(serde_json::json!({ "ok": true, "url": secure_url })))
                .into_response()
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(ErrorResponse { error: e }),
        )
            .into_response(),
    }
}

/// PUT /_storage/local/upload/{token} (dev/local testing mode)
pub async fn local_upload(
    State(state): State<Arc<AppState>>,
    Path(token): Path<String>,
    body: Bytes,
) -> impl IntoResponse {
    let StorageProvider::Local(ref local) = state.storage else {
        return (
            StatusCode::NOT_FOUND,
            Json(ErrorResponse {
                error: "local storage is not active".to_string(),
            }),
        )
            .into_response();
    };

    let claims = match local.verify_token(&token, "put") {
        Ok(c) => c,
        Err(msg) => {
            return (StatusCode::FORBIDDEN, Json(ErrorResponse { error: msg })).into_response();
        }
    };

    let path = match local.resolve_safe_path(&claims.key) {
        Ok(p) => p,
        Err(msg) => {
            return (StatusCode::BAD_REQUEST, Json(ErrorResponse { error: msg })).into_response();
        }
    };

    if let Some(parent) = path.parent() {
        if let Err(e) = tokio::fs::create_dir_all(parent).await {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: format!("failed to create storage dir: {e}"),
                }),
            )
                .into_response();
        }
    }

    match tokio::fs::write(&path, &body).await {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({ "ok": true }))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ErrorResponse {
                error: format!("failed to write file: {e}"),
            }),
        )
            .into_response(),
    }
}

/// GET /_storage/local/download/{token} (local storage mode, supports HTTP Range 206 + automatic HEVC->H.264 preview)
pub async fn local_download(
    State(state): State<Arc<AppState>>,
    Path(token): Path<String>,
    Query(query): Query<LocalDownloadQuery>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let StorageProvider::Local(ref local) = state.storage else {
        return (
            StatusCode::NOT_FOUND,
            Json(ErrorResponse {
                error: "local storage is not active".to_string(),
            }),
        )
            .into_response();
    };

    let claims = match local.verify_token(&token, "get") {
        Ok(c) => c,
        Err(msg) => {
            return (StatusCode::FORBIDDEN, Json(ErrorResponse { error: msg })).into_response();
        }
    };

    let mut path = match local.resolve_safe_path(&claims.key) {
        Ok(p) => p,
        Err(msg) => {
            return (StatusCode::BAD_REQUEST, Json(ErrorResponse { error: msg })).into_response();
        }
    };

    let want_preview = matches!(
        query.preview.as_deref(),
        Some("1") | Some("true") | Some("yes")
    );
    let mut ct = guess_mime(&claims.key);

    if want_preview && (ct == "video/mp4" || ct == "video/quicktime") {
        if let Some(preview_path) = ensure_h264_preview_if_hevc(&path).await {
            path = preview_path;
            ct = "video/mp4";
        }
    }

    let bytes = match tokio::fs::read(&path).await {
        Ok(b) => b,
        Err(_) => {
            return (
                StatusCode::NOT_FOUND,
                Json(ErrorResponse {
                    error: "file not found".to_string(),
                }),
            )
                .into_response();
        }
    };

    let total = bytes.len();

    if let Some(range_val) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some((start, end)) = parse_byte_range(range_val, total) {
            let slice = bytes[start..=end].to_vec();
            let content_range = format!("bytes {start}-{end}/{total}");
            return (
                StatusCode::PARTIAL_CONTENT,
                [
                    (header::CONTENT_TYPE, ct.to_string()),
                    (header::ACCEPT_RANGES, "bytes".to_string()),
                    (header::CONTENT_RANGE, content_range),
                    (header::CONTENT_LENGTH, slice.len().to_string()),
                    (header::CACHE_CONTROL, "private, max-age=3600".to_string()),
                ],
                slice,
            )
                .into_response();
        }
    }

    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, ct.to_string()),
            (header::ACCEPT_RANGES, "bytes".to_string()),
            (header::CONTENT_LENGTH, total.to_string()),
            (header::CACHE_CONTROL, "private, max-age=3600".to_string()),
        ],
        bytes,
    )
        .into_response()
}

fn contains_subslice(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

async fn ensure_h264_preview_if_hevc(orig_path: &std::path::Path) -> Option<std::path::PathBuf> {
    let preview_path = std::path::PathBuf::from(format!("{}.preview.h264.mp4", orig_path.display()));
    if tokio::fs::metadata(&preview_path).await.is_ok() {
        return Some(preview_path);
    }

    let data = tokio::fs::read(orig_path).await.ok()?;
    let is_hevc = contains_subslice(&data, b"hvc1") || contains_subslice(&data, b"hev1");
    let has_avc = contains_subslice(&data, b"avc1");
    if !is_hevc || has_avc {
        return None;
    }

    let tmp_path = std::path::PathBuf::from(format!(
        "{}.preview.tmp.{}.mp4",
        orig_path.display(),
        uuid::Uuid::new_v4().simple()
    ));

    let mut cmd = tokio::process::Command::new("ffmpeg");
    cmd.arg("-y")
        .arg("-i")
        .arg(orig_path)
        .args([
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-crf",
            "25",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
        ])
        .arg(&tmp_path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    match cmd.status().await {
        Ok(st) if st.success() => {
            if tokio::fs::rename(&tmp_path, &preview_path).await.is_ok() {
                Some(preview_path)
            } else {
                let _ = tokio::fs::remove_file(&tmp_path).await;
                None
            }
        }
        _ => {
            let _ = tokio::fs::remove_file(&tmp_path).await;
            None
        }
    }
}

fn parse_byte_range(header_val: &str, total: usize) -> Option<(usize, usize)> {
    if total == 0 {
        return None;
    }
    let spec = header_val.trim().strip_prefix("bytes=")?;
    let first_range = spec.split(',').next()?.trim();
    let (start_s, end_s) = first_range.split_once('-')?;

    if start_s.is_empty() {
        // Suffix range: bytes=-500
        let suffix: usize = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }

    let start: usize = start_s.parse().ok()?;
    if start >= total {
        return None;
    }
    let end = if end_s.is_empty() {
        total - 1
    } else {
        end_s.parse::<usize>().ok()?.min(total - 1)
    };
    if start > end {
        return None;
    }
    Some((start, end))
}

fn guess_mime(key: &str) -> &'static str {
    let lower = key.to_ascii_lowercase();
    if lower.ends_with(".mp4") {
        "video/mp4"
    } else if lower.ends_with(".webm") {
        "video/webm"
    } else if lower.ends_with(".mov") {
        "video/quicktime"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else {
        "application/octet-stream"
    }
}
