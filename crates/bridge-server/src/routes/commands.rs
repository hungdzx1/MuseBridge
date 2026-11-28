use crate::db::{attach_signed_files, ClaimError, StoredFileRow, SubmitResultError};
use crate::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use muse_shared::{
    CommandStatus, CommandsListResponse, CreateCommandRequest, ErrorResponse, SubmitResultRequest,
    UploadUrlRequest, UploadUrlResponse,
};
use serde::Deserialize;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct ListCommandsQuery {
    pub status: Option<String>,
    pub account: Option<String>,
    pub limit: Option<usize>,
}

#[derive(Debug, Deserialize)]
pub struct ClaimQuery {
    pub account: Option<String>,
}

fn err_json(status: StatusCode, msg: impl Into<String>) -> axum::response::Response {
    (status, Json(ErrorResponse { error: msg.into() })).into_response()
}

pub async fn create_command(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<CreateCommandRequest>,
) -> impl IntoResponse {
    let text = payload.text.trim();
    if text.is_empty() {
        return err_json(StatusCode::BAD_REQUEST, "text is required and cannot be empty");
    }

    let source = payload
        .source
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("my-tool");

    let batch_id = payload
        .batch_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let id = Uuid::new_v4().simple().to_string()[..12].to_string();
    let allowed: Vec<String> = payload
        .allowed_accounts
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    match state.db.create_command(&id, text, source, batch_id, &allowed) {
        Ok(cmd) => (StatusCode::CREATED, Json(cmd)).into_response(),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn list_commands(
    State(state): State<Arc<AppState>>,
    Query(query): Query<ListCommandsQuery>,
) -> impl IntoResponse {
    let status_filter = match query.status.as_deref() {
        None | Some("") => None,
        Some(s) => match CommandStatus::from_str(s) {
            Some(st) => Some(st),
            None => {
                return err_json(
                    StatusCode::BAD_REQUEST,
                    "invalid status filter (expected pending|processing|done|failed)",
                );
            }
        },
    };

    let account_filter = query
        .account
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let bridge_state = state.db.get_bridge_state(600).unwrap_or(muse_shared::BridgeControlState {
        active: true,
        stop_poll: false,
        last_heartbeat_at: None,
        updated_at: String::new(),
    });

    // When Muse polls status=pending while Bridge is paused or stop_poll is set,
    // return empty commands immediately with bridge_active/stop_poll flags.
    if status_filter == Some(CommandStatus::Pending) && (!bridge_state.active || bridge_state.stop_poll) {
        return (
            StatusCode::OK,
            Json(CommandsListResponse {
                commands: vec![],
                bridge_active: bridge_state.active,
                stop_poll: bridge_state.stop_poll,
            }),
        )
            .into_response();
    }

    match state.db.list_commands(status_filter, account_filter, query.limit) {
        Ok(rows) => {
            let commands = rows
                .into_iter()
                .map(|(cmd, files)| {
                    attach_signed_files(cmd, files, |f| state.storage.create_download_url(f))
                })
                .collect();
            (
                StatusCode::OK,
                Json(CommandsListResponse {
                    commands,
                    bridge_active: bridge_state.active,
                    stop_poll: bridge_state.stop_poll,
                }),
            )
                .into_response()
        }
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn claim_command(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(query): Query<ClaimQuery>,
) -> impl IntoResponse {
    let claimed_by = query
        .account
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    match state.db.claim_command(&id, claimed_by) {
        Ok(Some((cmd, files))) => {
            let signed = attach_signed_files(cmd, files, |f| state.storage.create_download_url(f));
            (StatusCode::OK, Json(signed)).into_response()
        }
        Ok(None) => err_json(StatusCode::NOT_FOUND, "command not found"),
        Err(ClaimError::AlreadyClaimed) => err_json(StatusCode::CONFLICT, "already claimed"),
        Err(ClaimError::NotAllowedForAccount) => {
            err_json(StatusCode::FORBIDDEN, "command is assigned to another account")
        }
        Err(ClaimError::Internal(e)) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn create_upload_url(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<UploadUrlRequest>,
) -> impl IntoResponse {
    if payload.size > state.config.max_file_size_bytes {
        return err_json(StatusCode::PAYLOAD_TOO_LARGE, "file size exceeds 200 MB limit");
    }

    let safe_filename = sanitize_filename(&payload.filename);
    if safe_filename.is_empty() {
        return err_json(StatusCode::BAD_REQUEST, "filename is required");
    }

    match state.db.get_command(&id) {
        Ok(None) => return err_json(StatusCode::NOT_FOUND, "command not found"),
        Err(e) => return err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
        Ok(Some(_)) => {}
    }

    let rand_prefix = Uuid::new_v4().simple().to_string()[..12].to_string();
    let file_id = format!("{rand_prefix}-{safe_filename}");
    let key = format!("commands/{id}/{file_id}");
    let content_type = if payload.content_type.trim().is_empty() {
        "application/octet-stream".to_string()
    } else {
        payload.content_type.trim().to_string()
    };

    let signed = state
        .storage
        .create_upload_url(&file_id, &key, &content_type);

    let row = StoredFileRow {
        file_id: file_id.clone(),
        command_id: id,
        filename: safe_filename.clone(),
        size: payload.size,
        content_type: content_type.clone(),
        direction: payload.direction,
        storage_key: key.clone(),
        external_url: None,
    };

    if let Err(e) = state.db.add_file(&row) {
        return err_json(StatusCode::INTERNAL_SERVER_ERROR, e);
    }

    let resp = UploadUrlResponse {
        file_id,
        key,
        filename: safe_filename,
        size: payload.size,
        content_type,
        direction: payload.direction,
        upload_url: signed.upload_url,
        upload_expires_at: signed
            .expires_at
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
    };

    (StatusCode::CREATED, Json(resp)).into_response()
}

pub async fn submit_result(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<SubmitResultRequest>,
) -> impl IntoResponse {
    match state.db.submit_result(&id, payload.status, &payload.result) {
        Ok(Some((cmd, files))) => {
            let signed = attach_signed_files(cmd, files, |f| state.storage.create_download_url(f));
            (StatusCode::OK, Json(signed)).into_response()
        }
        Ok(None) => err_json(StatusCode::NOT_FOUND, "command not found"),
        Err(SubmitResultError::InvalidStatus) => {
            err_json(StatusCode::BAD_REQUEST, "status must be 'done' or 'failed'")
        }
        Err(SubmitResultError::AlreadyFinalized) => {
            err_json(StatusCode::CONFLICT, "command is already finalized")
        }
        Err(SubmitResultError::Internal(e)) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

fn sanitize_filename(name: &str) -> String {
    let base = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();
    base.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .take(120)
        .collect()
}
