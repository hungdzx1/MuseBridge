use crate::config::load_settings;
use muse_shared::{
    ApproveVideoRequest, BatchApproveVideoItem, BatchApproveVideoRequest, BridgeControlState,
    ClearHistoryRequest, CommandRecord, CommandsListResponse, CreateCommandRequest, ExecutionMode,
    FileDirection, FileStage, HealthResponse, MediaProvider, RegenerateImagesRequest,
    RuntimeBridgeSettings, TaskKind, UpdateRuntimeBridgeSettings, UploadUrlRequest,
    UploadUrlResponse,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::sync::Semaphore;
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize)]
pub struct ReuseInputFile {
    pub filename: String,
    pub content_type: String,
    pub download_url: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BatchInputItem {
    pub client_id: String,
    pub prompt: String,
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub file_paths: Vec<String>,
    #[serde(default)]
    pub reuse_files: Vec<ReuseInputFile>,
    #[serde(default)]
    pub allowed_accounts: Vec<String>,
    #[serde(default)]
    pub execution_mode: Option<ExecutionMode>,
    #[serde(default)]
    pub task_kind: Option<TaskKind>,
    #[serde(default)]
    pub image_provider: Option<MediaProvider>,
    #[serde(default)]
    pub video_provider: Option<MediaProvider>,
    #[serde(default)]
    pub raw_prompt: bool,
    #[serde(default)]
    pub image_prompt: Option<String>,
    #[serde(default)]
    pub video_prompt: Option<String>,
    #[serde(default)]
    pub image_count: Option<u32>,
    #[serde(default)]
    pub aspect_ratio: Option<String>,
    #[serde(default)]
    pub video_duration: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatchItemProgress {
    pub client_id: String,
    pub status: String, // "uploading" | "queued" | "error"
    pub command_id: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatchSubmitSummary {
    pub batch_id: String,
    pub total: usize,
    pub succeeded: usize,
    pub failed: usize,
}

fn http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

fn require_bridge_cfg(app: &AppHandle) -> Result<(String, String), String> {
    let cfg = load_settings(app)?;
    if cfg.bridge_url.trim().is_empty() || cfg.bridge_token.trim().is_empty() {
        return Err("Chưa cấu hình Bridge URL hoặc BRIDGE_TOKEN trong Cài đặt.".to_string());
    }
    Ok((
        cfg.bridge_url.trim().trim_end_matches('/').to_string(),
        cfg.bridge_token.trim().to_string(),
    ))
}

pub async fn check_bridge_health(bridge_url: &str) -> Result<HealthResponse, String> {
    let url = format!("{}/healthz", bridge_url.trim_end_matches('/'));
    let resp = http_client()
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Không kết nối được Bridge Server: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Bridge trả về HTTP {}", resp.status()));
    }
    resp.json::<HealthResponse>()
        .await
        .map_err(|e| format!("Phản hồi /healthz không hợp lệ: {e}"))
}

pub async fn fetch_bootstrap_preview(bridge_url: &str) -> Result<String, String> {
    let url = format!("{}/muse-bootstrap.md", bridge_url.trim_end_matches('/'));
    let resp = http_client()
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Không tải được muse-bootstrap.md: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    resp.text().await.map_err(|e| e.to_string())
}

pub async fn list_bridge_commands(
    app: &AppHandle,
    status: Option<String>,
) -> Result<Vec<CommandRecord>, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let mut url = format!("{base}/commands");
    if let Some(st) = status.as_deref().filter(|s| !s.is_empty() && *s != "all") {
        url.push_str(&format!("?status={st}"));
    }

    let resp = http_client()
        .get(&url)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("Lỗi gọi GET /commands: {e}"))?;

    if !resp.status().is_success() {
        let status_code = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("Bridge trả về {status_code}: {txt}"));
    }

    let list = resp
        .json::<CommandsListResponse>()
        .await
        .map_err(|e| format!("Parse JSON thất bại: {e}"))?;
    Ok(list.commands)
}

pub async fn submit_batch(
    app: AppHandle,
    items: Vec<BatchInputItem>,
) -> Result<BatchSubmitSummary, String> {
    let (base_s, token_s) = require_bridge_cfg(&app)?;
    if items.is_empty() {
        return Err("Danh sách đầu vào đang trống.".to_string());
    }

    let batch_id = format!("batch_{}", &Uuid::new_v4().simple().to_string()[..8]);
    let total = items.len();
    let sem = Arc::new(Semaphore::new(3));
    let client = Arc::new(http_client());
    let base_url = Arc::new(base_s);
    let token = Arc::new(token_s);

    let mut handles = Vec::with_capacity(total);
    for item in items {
        let sem = sem.clone();
        let client = client.clone();
        let base_url = base_url.clone();
        let token = token.clone();
        let batch_id_clone = batch_id.clone();
        let app_handle = app.clone();

        handles.push(tokio::spawn(async move {
            let _permit = sem.acquire_owned().await.ok()?;
            let _ = app_handle.emit(
                "batch:progress",
                BatchItemProgress {
                    client_id: item.client_id.clone(),
                    status: "uploading".to_string(),
                    command_id: None,
                    message: "Đang tạo Task & tải file đầu vào...".to_string(),
                },
            );

            match submit_single_item(&client, &base_url, &token, &batch_id_clone, &item).await {
                Ok(cmd_id) => {
                    let _ = app_handle.emit(
                        "batch:progress",
                        BatchItemProgress {
                            client_id: item.client_id.clone(),
                            status: "queued".to_string(),
                            command_id: Some(cmd_id),
                            message: "Đã gửi lên Bridge & kích hoạt xử lý!".to_string(),
                        },
                    );
                    Some(true)
                }
                Err(err) => {
                    let _ = app_handle.emit(
                        "batch:progress",
                        BatchItemProgress {
                            client_id: item.client_id.clone(),
                            status: "error".to_string(),
                            command_id: None,
                            message: err,
                        },
                    );
                    Some(false)
                }
            }
        }));
    }

    let mut succeeded = 0usize;
    let mut failed = 0usize;
    for h in handles {
        match h.await {
            Ok(Some(true)) => succeeded += 1,
            _ => failed += 1,
        }
    }

    Ok(BatchSubmitSummary {
        batch_id,
        total,
        succeeded,
        failed,
    })
}

async fn submit_single_item(
    client: &reqwest::Client,
    base_url: &str,
    token: &str,
    batch_id: &str,
    item: &BatchInputItem,
) -> Result<String, String> {
    let prompt = item.prompt.trim();
    if prompt.is_empty() {
        return Err("Prompt trống".to_string());
    }

    let mut all_paths: Vec<String> = item.file_paths.clone();
    if let Some(ref single) = item.file_path {
        if !single.trim().is_empty() && !all_paths.iter().any(|p| p == single) {
            all_paths.push(single.clone());
        }
    }
    let has_uploads = !all_paths.is_empty() || !item.reuse_files.is_empty();

    // 1. POST /commands (defer_start = true when uploading input files so Worker waits until upload completes)
    let create_req = CreateCommandRequest {
        text: prompt.to_string(),
        source: Some("muse-bridge-desktop".to_string()),
        batch_id: Some(batch_id.to_string()),
        allowed_accounts: item.allowed_accounts.clone(),
        execution_mode: item.execution_mode,
        task_kind: item.task_kind,
        image_provider: item.image_provider,
        video_provider: item.video_provider,
        raw_prompt: item.raw_prompt,
        image_prompt: item.image_prompt.clone(),
        video_prompt: item.video_prompt.clone(),
        image_count: item.image_count,
        aspect_ratio: item.aspect_ratio.clone(),
        video_duration: item.video_duration,
        defer_start: has_uploads,
    };

    let create_resp = client
        .post(format!("{base_url}/commands"))
        .bearer_auth(token)
        .json(&create_req)
        .send()
        .await
        .map_err(|e| format!("POST /commands lỗi: {e}"))?;

    if !create_resp.status().is_success() {
        let code = create_resp.status();
        let body = create_resp.text().await.unwrap_or_default();
        return Err(format!("POST /commands trả {code}: {body}"));
    }

    let created: CommandRecord = create_resp
        .json()
        .await
        .map_err(|e| format!("Parse lệnh thất bại: {e}"))?;

    // 2. Upload all attached input files
    for file_path in all_paths {
        let p = Path::new(&file_path);
        if !p.exists() || !p.is_file() {
            continue;
        }
        let bytes = tokio::fs::read(p)
            .await
            .map_err(|e| format!("Không đọc được file {}: {e}", file_path))?;
        let filename = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("input.bin")
            .to_string();
        let content_type = guess_mime(&filename).to_string();

        let up_req = UploadUrlRequest {
            filename,
            content_type: content_type.clone(),
            size: bytes.len() as u64,
            direction: FileDirection::Input,
            stage: Some(FileStage::Input),
        };

        let up_resp = client
            .post(format!("{base_url}/commands/{}/upload-url", created.id))
            .bearer_auth(token)
            .json(&up_req)
            .send()
            .await
            .map_err(|e| format!("POST /upload-url lỗi: {e}"))?;

        if !up_resp.status().is_success() {
            let code = up_resp.status();
            let body = up_resp.text().await.unwrap_or_default();
            return Err(format!("POST /upload-url trả {code}: {body}"));
        }

        let up_data: UploadUrlResponse = up_resp
            .json()
            .await
            .map_err(|e| format!("Parse upload-url thất bại: {e}"))?;

        let trimmed_upload = up_data.upload_url.trim();
        let final_upload_url =
            if trimmed_upload.starts_with("http://") || trimmed_upload.starts_with("https://") {
                trimmed_upload.to_string()
            } else {
                format!("https://{trimmed_upload}")
            };

        let put_resp = client
            .put(&final_upload_url)
            .header("Content-Type", content_type)
            .body(bytes)
            .send()
            .await
            .map_err(|e| format!("PUT file lên storage lỗi ({final_upload_url}): {e}"))?;

        if !put_resp.status().is_success() {
            let code = put_resp.status();
            let body = put_resp.text().await.unwrap_or_default();
            return Err(format!("Storage PUT trả {code}: {body}"));
        }
    }

    // 3. Re-attach remote input files when cloning/regenerating
    for rf in &item.reuse_files {
        if rf.download_url.trim().is_empty() {
            continue;
        }
        let dl_resp = client
            .get(rf.download_url.trim())
            .send()
            .await
            .map_err(|e| format!("Không tải lại được file gốc {}: {e}", rf.filename))?;
        if !dl_resp.status().is_success() {
            return Err(format!(
                "Tải lại file gốc {} trả về HTTP {}",
                rf.filename,
                dl_resp.status()
            ));
        }
        let bytes = dl_resp.bytes().await.map_err(|e| e.to_string())?.to_vec();
        let content_type = if rf.content_type.trim().is_empty() {
            guess_mime(&rf.filename).to_string()
        } else {
            rf.content_type.clone()
        };

        let up_req = UploadUrlRequest {
            filename: rf.filename.clone(),
            content_type: content_type.clone(),
            size: bytes.len() as u64,
            direction: FileDirection::Input,
            stage: Some(FileStage::Input),
        };
        let up_resp = client
            .post(format!("{base_url}/commands/{}/upload-url", created.id))
            .bearer_auth(token)
            .json(&up_req)
            .send()
            .await
            .map_err(|e| format!("POST /upload-url (reuse) lỗi: {e}"))?;
        if !up_resp.status().is_success() {
            let code = up_resp.status();
            let body = up_resp.text().await.unwrap_or_default();
            return Err(format!("POST /upload-url (reuse) trả {code}: {body}"));
        }
        let up_data: UploadUrlResponse = up_resp
            .json()
            .await
            .map_err(|e| format!("Parse upload-url thất bại: {e}"))?;
        let trimmed_upload = up_data.upload_url.trim();
        let final_upload_url =
            if trimmed_upload.starts_with("http://") || trimmed_upload.starts_with("https://") {
                trimmed_upload.to_string()
            } else {
                format!("https://{trimmed_upload}")
            };
        let put_resp = client
            .put(&final_upload_url)
            .header("Content-Type", content_type)
            .body(bytes)
            .send()
            .await
            .map_err(|e| format!("PUT file gốc lên storage lỗi: {e}"))?;
        if !put_resp.status().is_success() {
            let code = put_resp.status();
            let body = put_resp.text().await.unwrap_or_default();
            return Err(format!("Storage PUT (reuse) trả {code}: {body}"));
        }
    }

    // 4. Signal Bridge Server that all input uploads are finished -> move draft to queued!
    if has_uploads {
        let start_resp = client
            .post(format!("{base_url}/commands/{}/start", created.id))
            .bearer_auth(token)
            .send()
            .await
            .map_err(|e| format!("POST /commands/{}/start lỗi: {e}", created.id))?;
        if !start_resp.status().is_success() {
            let code = start_resp.status();
            let body = start_resp.text().await.unwrap_or_default();
            return Err(format!("Kích hoạt task thất bại ({code}): {body}"));
        }
    }

    Ok(created.id)
}

pub async fn regenerate_task_images(
    app: &AppHandle,
    command_id: &str,
    req: RegenerateImagesRequest,
) -> Result<CommandRecord, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let resp = http_client()
        .post(format!("{base}/commands/{command_id}/regenerate-images"))
        .bearer_auth(&token)
        .json(&req)
        .send()
        .await
        .map_err(|e| format!("Lỗi gọi tạo lại ảnh: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Tạo lại ảnh lỗi ({code}): {body}"));
    }
    resp.json::<CommandRecord>().await.map_err(|e| e.to_string())
}

pub async fn approve_task_video(
    app: &AppHandle,
    command_id: &str,
    req: ApproveVideoRequest,
) -> Result<CommandRecord, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let resp = http_client()
        .post(format!("{base}/commands/{command_id}/approve-video"))
        .bearer_auth(&token)
        .json(&req)
        .send()
        .await
        .map_err(|e| format!("Lỗi duyệt tạo video: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Duyệt tạo video lỗi ({code}): {body}"));
    }
    resp.json::<CommandRecord>().await.map_err(|e| e.to_string())
}

pub async fn batch_approve_task_videos(
    app: &AppHandle,
    items: Vec<BatchApproveVideoItem>,
) -> Result<Value, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let resp = http_client()
        .post(format!("{base}/commands/batch-approve-video"))
        .bearer_auth(&token)
        .json(&BatchApproveVideoRequest { items })
        .send()
        .await
        .map_err(|e| format!("Lỗi duyệt hàng loạt video: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Duyệt hàng loạt lỗi ({code}): {body}"));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

pub async fn retry_task(app: &AppHandle, command_id: &str) -> Result<CommandRecord, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let resp = http_client()
        .post(format!("{base}/commands/{command_id}/retry"))
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("Lỗi thử lại task: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Thử lại task lỗi ({code}): {body}"));
    }
    resp.json::<CommandRecord>().await.map_err(|e| e.to_string())
}

pub async fn delete_task(app: &AppHandle, command_id: &str) -> Result<Value, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let resp = http_client()
        .delete(format!("{base}/commands/{command_id}"))
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("Lỗi xóa task: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Xóa task lỗi ({code}): {body}"));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

pub async fn delete_task_file(
    app: &AppHandle,
    command_id: &str,
    file_id: &str,
) -> Result<CommandRecord, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let resp = http_client()
        .delete(format!("{base}/commands/{command_id}/files/{file_id}"))
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("Lỗi xóa ảnh/file: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Xóa file lỗi ({code}): {body}"));
    }
    resp.json::<CommandRecord>().await.map_err(|e| e.to_string())
}

pub async fn clear_task_history(app: &AppHandle, statuses: Vec<String>) -> Result<Value, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let resp = http_client()
        .post(format!("{base}/commands/clear-history"))
        .bearer_auth(&token)
        .json(&ClearHistoryRequest { statuses })
        .send()
        .await
        .map_err(|e| format!("Lỗi dọn lịch sử: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Dọn lịch sử lỗi ({code}): {body}"));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

pub async fn get_runtime_settings(app: &AppHandle) -> Result<RuntimeBridgeSettings, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let resp = http_client()
        .get(format!("{base}/bridge/runtime-settings"))
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("Lỗi đọc cấu hình runtime: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Runtime settings lỗi ({code}): {body}"));
    }
    resp.json::<RuntimeBridgeSettings>()
        .await
        .map_err(|e| e.to_string())
}

pub async fn update_runtime_settings(
    app: &AppHandle,
    patch: UpdateRuntimeBridgeSettings,
) -> Result<RuntimeBridgeSettings, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let resp = http_client()
        .put(format!("{base}/bridge/runtime-settings"))
        .bearer_auth(&token)
        .json(&patch)
        .send()
        .await
        .map_err(|e| format!("Lỗi cập nhật cấu hình runtime: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Cập nhật runtime lỗi ({code}): {body}"));
    }
    resp.json::<RuntimeBridgeSettings>()
        .await
        .map_err(|e| e.to_string())
}

pub async fn muse2api_request(
    app: &AppHandle,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let clean_path = path.trim_start_matches('/');
    let url = format!("{base}/muse2api/{clean_path}");
    let m = reqwest::Method::from_bytes(method.trim().to_ascii_uppercase().as_bytes())
        .map_err(|_| format!("HTTP method không hợp lệ: {method}"))?;

    let mut req = http_client().request(m, &url).bearer_auth(&token);
    if let Some(b) = body {
        req = req.json(&b);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Lỗi gọi /muse2api/{clean_path}: {e}"))?;

    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    let parsed = serde_json::from_str::<Value>(&text).unwrap_or_else(|_| serde_json::json!({ "raw": text }));
    if !status.is_success() {
        let msg = parsed
            .get("detail")
            .or_else(|| parsed.get("error"))
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| text.clone());
        return Err(format!("({status}) {msg}"));
    }
    Ok(parsed)
}

pub async fn flow2api_request(
    app: &AppHandle,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let clean_path = path.trim_start_matches('/');
    let url = format!("{base}/flow2api/{clean_path}");
    let m = reqwest::Method::from_bytes(method.trim().to_ascii_uppercase().as_bytes())
        .map_err(|_| format!("HTTP method không hợp lệ: {method}"))?;

    let mut req = http_client().request(m, &url).bearer_auth(&token);
    if let Some(b) = body {
        req = req.json(&b);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Lỗi gọi /flow2api/{clean_path}: {e}"))?;

    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    let parsed =
        serde_json::from_str::<Value>(&text).unwrap_or_else(|_| serde_json::json!({ "raw": text }));
    if !status.is_success() {
        let msg = parsed
            .get("detail")
            .or_else(|| parsed.get("error"))
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| text.clone());
        return Err(format!("({status}) {msg}"));
    }
    Ok(parsed)
}

pub async fn download_muse2api_extension(app: &AppHandle) -> Result<String, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let cfg = load_settings(app)?;
    let out_dir = Path::new(&cfg.output_dir);
    tokio::fs::create_dir_all(out_dir)
        .await
        .map_err(|e| format!("Không tạo được thư mục output: {e}"))?;

    let resp = http_client()
        .get(format!("{base}/muse2api/extension.zip"))
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("Không tải được extension: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Tải extension lỗi HTTP {}", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let dest = out_dir.join("muse2api-chrome-extension.zip");
    tokio::fs::write(&dest, &bytes)
        .await
        .map_err(|e| format!("Ghi file extension thất bại: {e}"))?;
    Ok(dest.to_string_lossy().to_string())
}

pub async fn download_file_to_output(
    app: &AppHandle,
    download_url: &str,
    filename: &str,
) -> Result<String, String> {
    let cfg = load_settings(app)?;
    let out_dir = Path::new(&cfg.output_dir);
    tokio::fs::create_dir_all(out_dir)
        .await
        .map_err(|e| format!("Không tạo được thư mục output: {e}"))?;

    let resp = http_client()
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("Tải file thất bại: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Tải file trả về HTTP {}", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;

    let safe_name = filename
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .collect::<String>();
    let ts = chrono::Utc::now().timestamp();
    let dest = out_dir.join(format!("{ts}_{safe_name}"));
    tokio::fs::write(&dest, &bytes)
        .await
        .map_err(|e| format!("Ghi file thất bại: {e}"))?;

    Ok(dest.to_string_lossy().to_string())
}

pub async fn send_bridge_control(app: &AppHandle, action: &str) -> Result<BridgeControlState, String> {
    let (base, token) = require_bridge_cfg(app)?;
    let url = format!("{base}/bridge/{action}");
    let client = http_client();
    let req = if action == "status" {
        client.get(&url)
    } else {
        client.post(&url)
    };
    let resp = req
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("Lỗi gọi /bridge/{action}: {e}"))?;
    if !resp.status().is_success() {
        let code = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("/bridge/{action} trả về {code}: {body}"));
    }
    resp.json::<BridgeControlState>()
        .await
        .map_err(|e| format!("Parse BridgeControlState lỗi: {e}"))
}

fn guess_mime(filename: &str) -> &'static str {
    let lower = filename.to_ascii_lowercase();
    if lower.ends_with(".mp4") {
        "video/mp4"
    } else if lower.ends_with(".mov") {
        "video/quicktime"
    } else if lower.ends_with(".webm") {
        "video/webm"
    } else if lower.ends_with(".3gp") {
        "video/3gpp"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".heic") {
        "image/heic"
    } else if lower.ends_with(".heif") {
        "image/heif"
    } else if lower.ends_with(".avif") {
        "image/avif"
    } else if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".m4a") {
        "audio/mp4"
    } else if lower.ends_with(".ogg") {
        "audio/ogg"
    } else if lower.ends_with(".flac") {
        "audio/flac"
    } else if lower.ends_with(".aac") {
        "audio/aac"
    } else if lower.ends_with(".opus") {
        "audio/opus"
    } else if lower.ends_with(".pdf") {
        "application/pdf"
    } else if lower.ends_with(".doc") {
        "application/msword"
    } else if lower.ends_with(".docx") {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    } else {
        "application/octet-stream"
    }
}
