use crate::db::{
    attach_signed_files, ClaimError, NewCommandParams, StageActionError, StoredFileRow,
    SubmitResultError,
};
use crate::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use muse_shared::{
    ApproveVideoRequest, BatchApproveVideoRequest, ClearHistoryRequest, CommandStatus,
    CommandsListResponse, CreateCommandRequest, ErrorResponse, ExecutionMode, FileDirection,
    FileStage, MediaProvider, RegenerateImagesRequest, SubmitResultRequest, TaskKind,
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

fn map_stage_err(e: StageActionError) -> axum::response::Response {
    match e {
        StageActionError::Busy => err_json(
            StatusCode::CONFLICT,
            "Task đang chạy xử lý, vui lòng đợi hoàn tất trước khi thao tác.",
        ),
        StageActionError::InvalidInput(m) => err_json(StatusCode::BAD_REQUEST, m),
        StageActionError::InvalidFileOwner(m) => err_json(StatusCode::BAD_REQUEST, m),
        StageActionError::Internal(m) => err_json(StatusCode::INTERNAL_SERVER_ERROR, m),
    }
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

    let runtime = state.runtime_secrets();
    let execution_mode = payload.execution_mode.unwrap_or(runtime.execution_mode);
    let task_kind = match execution_mode {
        ExecutionMode::AgentPoll => TaskKind::LegacyPoll,
        ExecutionMode::Muse2Api => payload.task_kind.unwrap_or(TaskKind::ImageToVideo),
    };

    let image_prompt = payload
        .image_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(Some(text));
    let video_prompt = payload
        .video_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let aspect_ratio = payload
        .aspect_ratio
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

    match state.db.create_command(NewCommandParams {
        id: &id,
        text,
        source,
        batch_id,
        allowed_accounts: &allowed,
        execution_mode,
        task_kind,
        image_provider: payload.image_provider.unwrap_or(MediaProvider::Muse),
        video_provider: payload.video_provider.unwrap_or(MediaProvider::Muse),
        raw_prompt: payload.raw_prompt,
        image_prompt,
        video_prompt,
        image_count: payload.image_count.unwrap_or(1),
        aspect_ratio,
        video_duration: payload.video_duration,
        defer_start: payload.defer_start,
    }) {
        Ok(cmd) => (StatusCode::CREATED, Json(cmd)).into_response(),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn start_command(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    match state.db.start_draft_command(&id) {
        Ok(Some((cmd, files))) => {
            let signed = attach_signed_files(cmd, files, |f| state.storage.create_download_url(f));
            (StatusCode::OK, Json(signed)).into_response()
        }
        Ok(None) => err_json(StatusCode::NOT_FOUND, "command not found"),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn get_command(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    match state.db.get_command(&id) {
        Ok(Some((cmd, files))) => {
            let signed = attach_signed_files(cmd, files, |f| state.storage.create_download_url(f));
            (StatusCode::OK, Json(signed)).into_response()
        }
        Ok(None) => err_json(StatusCode::NOT_FOUND, "command not found"),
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
                    "invalid status filter",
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

    let stage = payload.stage.unwrap_or(match payload.direction {
        FileDirection::Input => FileStage::Input,
        FileDirection::Output => FileStage::Output,
    });

    let row = StoredFileRow {
        file_id: file_id.clone(),
        command_id: id,
        filename: safe_filename.clone(),
        size: payload.size,
        content_type: content_type.clone(),
        direction: payload.direction,
        stage,
        round: 0,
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

pub async fn regenerate_images(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<RegenerateImagesRequest>,
) -> impl IntoResponse {
    match state.db.regenerate_images(&id, &payload) {
        Ok(Some((cmd, files))) => {
            let signed = attach_signed_files(cmd, files, |f| state.storage.create_download_url(f));
            (StatusCode::OK, Json(signed)).into_response()
        }
        Ok(None) => err_json(StatusCode::NOT_FOUND, "command not found"),
        Err(e) => map_stage_err(e),
    }
}

pub async fn approve_video(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<ApproveVideoRequest>,
) -> impl IntoResponse {
    match state.db.approve_video(&id, &payload) {
        Ok(Some((cmd, files))) => {
            let signed = attach_signed_files(cmd, files, |f| state.storage.create_download_url(f));
            (StatusCode::OK, Json(signed)).into_response()
        }
        Ok(None) => err_json(StatusCode::NOT_FOUND, "command not found"),
        Err(e) => map_stage_err(e),
    }
}

pub async fn batch_approve_video(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<BatchApproveVideoRequest>,
) -> impl IntoResponse {
    let mut approved = Vec::new();
    let mut errors = Vec::new();

    for item in payload.items {
        let req = ApproveVideoRequest {
            selected_file_ids: item.selected_file_ids,
            video_prompt: item.video_prompt,
            video_duration: item.video_duration,
            aspect_ratio: item.aspect_ratio,
            video_provider: item.video_provider,
            raw_prompt: item.raw_prompt,
        };
        match state.db.approve_video(&item.command_id, &req) {
            Ok(Some((cmd, files))) => {
                let signed =
                    attach_signed_files(cmd, files, |f| state.storage.create_download_url(f));
                approved.push(signed);
            }
            Ok(None) => errors.push(serde_json::json!({
                "command_id": item.command_id,
                "error": "command not found"
            })),
            Err(StageActionError::Busy) => errors.push(serde_json::json!({
                "command_id": item.command_id,
                "error": "task is busy"
            })),
            Err(StageActionError::InvalidInput(m))
            | Err(StageActionError::InvalidFileOwner(m))
            | Err(StageActionError::Internal(m)) => errors.push(serde_json::json!({
                "command_id": item.command_id,
                "error": m
            })),
        }
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "approved": approved,
            "errors": errors,
            "approved_count": approved.len(),
            "error_count": errors.len(),
        })),
    )
        .into_response()
}

pub async fn retry_command(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    match state.db.retry_failed_command(&id) {
        Ok(Some((cmd, files))) => {
            let signed = attach_signed_files(cmd, files, |f| state.storage.create_download_url(f));
            (StatusCode::OK, Json(signed)).into_response()
        }
        Ok(None) => err_json(StatusCode::NOT_FOUND, "command not found"),
        Err(e) => map_stage_err(e),
    }
}

pub async fn delete_command(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    match state.db.delete_command(&id) {
        Ok(Some(files)) => {
            for f in &files {
                state.storage.delete_best_effort(f);
            }
            (
                StatusCode::OK,
                Json(serde_json::json!({ "deleted": true, "id": id, "files_removed": files.len() })),
            )
                .into_response()
        }
        Ok(None) => err_json(StatusCode::NOT_FOUND, "command not found"),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn delete_command_file(
    State(state): State<Arc<AppState>>,
    Path((id, file_id)): Path<(String, String)>,
) -> impl IntoResponse {
    match state.db.delete_command_file(&id, &file_id) {
        Ok(Some(row)) => {
            state.storage.delete_best_effort(&row);
            match state.db.get_command(&id) {
                Ok(Some((cmd, files))) => {
                    let signed =
                        attach_signed_files(cmd, files, |f| state.storage.create_download_url(f));
                    (StatusCode::OK, Json(signed)).into_response()
                }
                _ => (StatusCode::OK, Json(serde_json::json!({ "deleted": true }))).into_response(),
            }
        }
        Ok(None) => err_json(StatusCode::NOT_FOUND, "file not found"),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

#[derive(Debug, Deserialize)]
pub struct FlowProgressRequest {
    pub progress: u32,
}

#[derive(Debug, Deserialize)]
pub struct FlowFinishRequest {
    pub stage: String, // "image" | "video"
    pub ok: bool,
    #[serde(default)]
    pub summary: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub gen_ms: Option<u64>,
}

pub async fn claim_flow_job(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    if let Ok(bs) = state.db.get_bridge_state(86400 * 30) {
        if !bs.active || bs.stop_poll {
            return (StatusCode::OK, Json(serde_json::json!({ "command": null }))).into_response();
        }
    }
    match state.db.claim_next_local_flow_job() {
        Ok(Some((cmd, files))) => {
            let signed = attach_signed_files(cmd, files, |f| state.storage.create_download_url(f));
            (StatusCode::OK, Json(serde_json::json!({ "command": signed }))).into_response()
        }
        Ok(None) => (StatusCode::OK, Json(serde_json::json!({ "command": null }))).into_response(),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn flow_progress(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<FlowProgressRequest>,
) -> impl IntoResponse {
    let _ = state
        .db
        .update_worker_progress(&id, payload.progress.clamp(1, 99), Some("flow2api-local"));
    (StatusCode::OK, Json(serde_json::json!({ "ok": true }))).into_response()
}

pub async fn flow_finish(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(payload): Json<FlowFinishRequest>,
) -> impl IntoResponse {
    let stage = payload.stage.trim().to_ascii_lowercase();
    if !payload.ok {
        let msg = payload
            .error
            .unwrap_or_else(|| "flow2api local báo lỗi không xác định".to_string());
        let _ = state.db.fail_worker_stage(&id, &stage, &msg);
        return (StatusCode::OK, Json(serde_json::json!({ "ok": true }))).into_response();
    }

    if stage == "image" {
        let next_status = match state.db.get_command(&id) {
            Ok(Some((cmd, _))) if cmd.task_kind == TaskKind::ImageToVideo => {
                CommandStatus::AwaitingReview
            }
            _ => CommandStatus::Done,
        };
        let summary = payload
            .summary
            .unwrap_or_else(|| "Đã tạo xong ảnh bằng Flow (Local).".to_string());
        let _ = state.db.finish_image_stage(
            &id,
            next_status,
            &summary,
            Some(0),
            payload.gen_ms,
            Some("flow2api-local"),
        );
    } else {
        let summary = payload
            .summary
            .unwrap_or_else(|| "Đã tạo xong video bằng Flow (Local).".to_string());
        let _ = state.db.finish_video_stage(
            &id,
            &summary,
            Some(0),
            payload.gen_ms,
            Some("flow2api-local"),
        );
    }

    (StatusCode::OK, Json(serde_json::json!({ "ok": true }))).into_response()
}

pub async fn clear_history(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<ClearHistoryRequest>,
) -> impl IntoResponse {
    match state.db.clear_history(&payload.statuses) {
        Ok((deleted_count, files)) => {
            for f in &files {
                state.storage.delete_best_effort(f);
            }
            (
                StatusCode::OK,
                Json(serde_json::json!({
                    "deleted_count": deleted_count,
                    "files_removed": files.len()
                })),
            )
                .into_response()
        }
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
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
