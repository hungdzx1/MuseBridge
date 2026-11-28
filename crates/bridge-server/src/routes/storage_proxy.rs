use crate::storage::StorageProvider;
use crate::AppState;
use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{header, StatusCode},
    response::IntoResponse,
    Json,
};
use muse_shared::ErrorResponse;
use std::sync::Arc;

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

/// GET /_storage/local/download/{token} (dev/local testing mode)
pub async fn local_download(
    State(state): State<Arc<AppState>>,
    Path(token): Path<String>,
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

    let path = match local.resolve_safe_path(&claims.key) {
        Ok(p) => p,
        Err(msg) => {
            return (StatusCode::BAD_REQUEST, Json(ErrorResponse { error: msg })).into_response();
        }
    };

    match tokio::fs::read(&path).await {
        Ok(bytes) => {
            let ct = guess_mime(&claims.key);
            (StatusCode::OK, [(header::CONTENT_TYPE, ct)], bytes).into_response()
        }
        Err(_) => (
            StatusCode::NOT_FOUND,
            Json(ErrorResponse {
                error: "file not found".to_string(),
            }),
        )
            .into_response(),
    }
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
