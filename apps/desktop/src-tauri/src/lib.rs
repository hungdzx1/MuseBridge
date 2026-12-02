mod accounts;
mod bridge_client;
mod config;
mod local_flow;
mod local_services;
mod onboarding;
mod prompts;

use accounts::{CreateAccountPayload, MuseAccount};
use bridge_client::{BatchInputItem, BatchSubmitSummary};
use config::DesktopSettings;
use local_services::{ServiceLogEntry, ServiceStatusInfo};
use muse_shared::{
    ApproveVideoRequest, BatchApproveVideoItem, BridgeControlState, CommandRecord, HealthResponse,
    MediaProvider, RegenerateImagesRequest, RuntimeBridgeSettings, UpdateRuntimeBridgeSettings,
};
use onboarding::WakeAccountResult;
use prompts::{CreatePromptPayload, SavedPrompt};
use serde_json::Value;
use tauri::{AppHandle, Manager, WindowEvent};

#[tauri::command]
fn get_settings(app: AppHandle) -> Result<DesktopSettings, String> {
    config::load_settings(&app)
}

#[tauri::command]
fn save_settings(app: AppHandle, settings: DesktopSettings) -> Result<DesktopSettings, String> {
    config::save_settings(&app, settings)
}

#[tauri::command]
async fn check_health(bridge_url: String) -> Result<HealthResponse, String> {
    bridge_client::check_bridge_health(&bridge_url).await
}

#[tauri::command]
async fn preview_bootstrap(bridge_url: String) -> Result<String, String> {
    bridge_client::fetch_bootstrap_preview(&bridge_url).await
}

#[tauri::command]
async fn list_commands(
    app: AppHandle,
    status: Option<String>,
) -> Result<Vec<CommandRecord>, String> {
    bridge_client::list_bridge_commands(&app, status).await
}

#[tauri::command]
async fn submit_batch(
    app: AppHandle,
    items: Vec<BatchInputItem>,
) -> Result<BatchSubmitSummary, String> {
    bridge_client::submit_batch(app, items).await
}

#[tauri::command]
async fn regenerate_task_images(
    app: AppHandle,
    command_id: String,
    image_prompt: Option<String>,
    image_count: Option<u32>,
    aspect_ratio: Option<String>,
    image_provider: Option<MediaProvider>,
    raw_prompt: Option<bool>,
) -> Result<CommandRecord, String> {
    bridge_client::regenerate_task_images(
        &app,
        &command_id,
        RegenerateImagesRequest {
            image_prompt,
            image_count,
            aspect_ratio,
            image_provider,
            raw_prompt,
        },
    )
    .await
}

#[tauri::command]
async fn approve_task_video(
    app: AppHandle,
    command_id: String,
    selected_file_ids: Vec<String>,
    video_prompt: Option<String>,
    video_duration: Option<u32>,
    aspect_ratio: Option<String>,
    video_provider: Option<MediaProvider>,
    raw_prompt: Option<bool>,
) -> Result<CommandRecord, String> {
    bridge_client::approve_task_video(
        &app,
        &command_id,
        ApproveVideoRequest {
            selected_file_ids,
            video_prompt,
            video_duration,
            aspect_ratio,
            video_provider,
            raw_prompt,
        },
    )
    .await
}

#[tauri::command]
async fn batch_approve_task_videos(
    app: AppHandle,
    items: Vec<BatchApproveVideoItem>,
) -> Result<Value, String> {
    bridge_client::batch_approve_task_videos(&app, items).await
}

#[tauri::command]
async fn retry_task(app: AppHandle, command_id: String) -> Result<CommandRecord, String> {
    bridge_client::retry_task(&app, &command_id).await
}

#[tauri::command]
async fn delete_task(app: AppHandle, command_id: String) -> Result<Value, String> {
    bridge_client::delete_task(&app, &command_id).await
}

#[tauri::command]
async fn delete_task_file(
    app: AppHandle,
    command_id: String,
    file_id: String,
) -> Result<CommandRecord, String> {
    bridge_client::delete_task_file(&app, &command_id, &file_id).await
}

#[tauri::command]
async fn clear_task_history(app: AppHandle, statuses: Vec<String>) -> Result<Value, String> {
    bridge_client::clear_task_history(&app, statuses).await
}

#[tauri::command]
async fn get_runtime_settings(app: AppHandle) -> Result<RuntimeBridgeSettings, String> {
    bridge_client::get_runtime_settings(&app).await
}

#[tauri::command]
async fn update_runtime_settings(
    app: AppHandle,
    payload: UpdateRuntimeBridgeSettings,
) -> Result<RuntimeBridgeSettings, String> {
    bridge_client::update_runtime_settings(&app, payload).await
}

#[tauri::command]
async fn muse2api_request(
    app: AppHandle,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    bridge_client::muse2api_request(&app, &method, &path, body).await
}

#[tauri::command]
async fn flow2api_request(
    app: AppHandle,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    // Always prefer local auto-started flow2api on 127.0.0.1:8000;
    // only proxy via Bridge Server if runtime flow2api_url is explicitly set to a remote URL.
    let use_remote = bridge_client::get_runtime_settings(&app)
        .await
        .ok()
        .map(|rt| {
            let u = rt.flow2api_url.trim().to_ascii_lowercase();
            !u.is_empty()
                && u != "local"
                && !u.contains("127.0.0.1")
                && !u.contains("localhost")
        })
        .unwrap_or(false);

    if use_remote {
        bridge_client::flow2api_request(&app, &method, &path, body).await
    } else {
        local_flow::local_flow2api_request(&method, &path, body).await
    }
}

#[tauri::command]
async fn download_muse2api_extension(app: AppHandle) -> Result<String, String> {
    bridge_client::download_muse2api_extension(&app).await
}

#[tauri::command]
async fn download_output(
    app: AppHandle,
    download_url: String,
    filename: String,
) -> Result<String, String> {
    bridge_client::download_file_to_output(&app, &download_url, &filename).await
}

#[tauri::command]
fn list_accounts(app: AppHandle) -> Result<Vec<MuseAccount>, String> {
    accounts::list_accounts(&app)
}

#[tauri::command]
fn add_account(app: AppHandle, payload: CreateAccountPayload) -> Result<MuseAccount, String> {
    accounts::add_account(&app, payload)
}

#[tauri::command]
fn mark_account_bootstrapped(
    app: AppHandle,
    account_id: String,
    done: bool,
) -> Result<Vec<MuseAccount>, String> {
    accounts::mark_bootstrapped(&app, &account_id, done)
}

#[tauri::command]
fn update_account_cookie(
    app: AppHandle,
    account_id: String,
    cookie_input: String,
) -> Result<Vec<MuseAccount>, String> {
    accounts::update_account_cookie(&app, &account_id, cookie_input)
}

#[tauri::command]
fn delete_account(app: AppHandle, account_id: String) -> Result<Vec<MuseAccount>, String> {
    accounts::delete_account(&app, &account_id)
}

#[tauri::command]
async fn open_muse_login(
    app: AppHandle,
    account_id: String,
    portal_url: String,
    cookie_input: String,
) -> Result<(), String> {
    onboarding::open_login_window(&app, &account_id, &portal_url, &cookie_input)
}

#[tauri::command]
fn send_bootstrap_message(
    app: AppHandle,
    account_id: String,
    text: String,
    auto_submit: bool,
) -> Result<(), String> {
    onboarding::send_text_to_login_window(&app, &account_id, &text, auto_submit)
}

#[tauri::command]
fn close_muse_login(app: AppHandle, account_id: String) -> Result<(), String> {
    onboarding::close_login_window(&app, &account_id)
}

#[tauri::command]
async fn wake_account_poll(
    app: AppHandle,
    account_id: String,
    portal_url: String,
    cookie_input: String,
    wake_message: String,
) -> Result<WakeAccountResult, String> {
    onboarding::wake_account_silently(&app, &account_id, &portal_url, &cookie_input, &wake_message)
        .await
}

#[tauri::command]
async fn bridge_status(app: AppHandle) -> Result<BridgeControlState, String> {
    bridge_client::send_bridge_control(&app, "status").await
}

#[tauri::command]
async fn bridge_heartbeat(app: AppHandle) -> Result<BridgeControlState, String> {
    bridge_client::send_bridge_control(&app, "heartbeat").await
}

#[tauri::command]
async fn bridge_pause(app: AppHandle) -> Result<BridgeControlState, String> {
    bridge_client::send_bridge_control(&app, "pause").await
}

#[tauri::command]
async fn bridge_stop_all(app: AppHandle) -> Result<BridgeControlState, String> {
    bridge_client::send_bridge_control(&app, "stop-all").await
}

#[tauri::command]
fn list_prompts(app: AppHandle) -> Result<Vec<SavedPrompt>, String> {
    prompts::list_prompts(&app)
}

#[tauri::command]
fn add_prompt(app: AppHandle, payload: CreatePromptPayload) -> Result<Vec<SavedPrompt>, String> {
    prompts::add_prompt(&app, payload)
}

#[tauri::command]
fn delete_prompt(app: AppHandle, prompt_id: String) -> Result<Vec<SavedPrompt>, String> {
    prompts::delete_prompt(&app, &prompt_id)
}

#[tauri::command]
fn get_local_services_status() -> Vec<ServiceStatusInfo> {
    local_services::manager().get_all_statuses()
}

#[tauri::command]
fn get_service_logs(service: String) -> Result<Vec<ServiceLogEntry>, String> {
    local_services::manager().get_logs(&service)
}

#[tauri::command]
fn clear_service_logs(service: String) -> Result<(), String> {
    local_services::manager().clear_logs(&service)
}

#[tauri::command]
fn start_local_service(service: String) -> Result<ServiceStatusInfo, String> {
    local_services::manager().start_service(&service)
}

#[tauri::command]
fn stop_local_service(service: String) -> Result<ServiceStatusInfo, String> {
    local_services::manager().stop_service(&service)
}

#[tauri::command]
fn restart_local_service(service: String) -> Result<ServiceStatusInfo, String> {
    local_services::manager().restart_service(&service)
}

#[tauri::command]
fn start_all_local_services() -> Vec<ServiceStatusInfo> {
    local_services::manager().start_all()
}

#[tauri::command]
fn stop_all_local_services() -> Vec<ServiceStatusInfo> {
    let mgr = local_services::manager();
    mgr.stop_all();
    mgr.get_all_statuses()
}

#[tauri::command]
async fn prepare_local_video_thumb(app: AppHandle, path: String) -> Result<String, String> {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    use std::path::PathBuf;

    let src = PathBuf::from(&path);
    if !src.is_file() {
        return Err("Video file not found".to_string());
    }

    let mtime_secs = std::fs::metadata(&src)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    mtime_secs.hash(&mut hasher);
    let key = format!("{:016x}", hasher.finish());

    let cache_dir = config::app_data_dir(&app)?.join("thumb_cache");
    std::fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;
    let out_jpg = cache_dir.join(format!("{key}.jpg"));
    if out_jpg.is_file() {
        return Ok(out_jpg.to_string_lossy().to_string());
    }

    let tmp_jpg = cache_dir.join(format!("{key}.{}.tmp.jpg", uuid::Uuid::new_v4().simple()));
    let mut cmd = tokio::process::Command::new("ffmpeg");
    cmd.args(["-y", "-ss", "0.2", "-i"])
        .arg(&src)
        .args(["-frames:v", "1", "-q:v", "3", "-vf", "scale=480:-2"])
        .arg(&tmp_jpg)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let ok = cmd.status().await.map(|s| s.success()).unwrap_or(false);
    if ok && tmp_jpg.is_file() {
        let _ = tokio::fs::rename(&tmp_jpg, &out_jpg).await;
        if out_jpg.is_file() {
            return Ok(out_jpg.to_string_lossy().to_string());
        }
    }
    let _ = tokio::fs::remove_file(&tmp_jpg).await;

    // Fallback: try at t=0 for ultra-short videos (<0.2s)
    let mut cmd2 = tokio::process::Command::new("ffmpeg");
    cmd2.args(["-y", "-i"])
        .arg(&src)
        .args(["-frames:v", "1", "-q:v", "3", "-vf", "scale=480:-2"])
        .arg(&out_jpg)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd2.creation_flags(CREATE_NO_WINDOW);
    }
    let ok2 = cmd2.status().await.map(|s| s.success()).unwrap_or(false);
    if ok2 && out_jpg.is_file() {
        Ok(out_jpg.to_string_lossy().to_string())
    } else {
        Err("Không trích xuất được khung hình xem trước từ video".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            local_services::init_app_handle(handle.clone());

            let settings = config::load_settings(&handle).unwrap_or_default();
            if settings.local_mode && settings.auto_start_local {
                local_services::manager().start_all();
            } else {
                // Still keep local Flow2API auto-started if user only uses remote Bridge
                local_flow::start_local_flow2api();
            }

            local_flow::spawn_local_flow_worker(handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { .. } = event {
                    let app = window.app_handle().clone();
                    let _ = tauri::async_runtime::block_on(async move {
                        let _ = tokio::time::timeout(
                            std::time::Duration::from_millis(800),
                            bridge_client::send_bridge_control(&app, "pause"),
                        )
                        .await;
                    });
                    // Tree-kill Bridge Server, Muse2API, Flow2API & any child Chromium processes
                    local_services::manager().stop_all();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            check_health,
            preview_bootstrap,
            list_commands,
            submit_batch,
            regenerate_task_images,
            approve_task_video,
            batch_approve_task_videos,
            retry_task,
            delete_task,
            delete_task_file,
            clear_task_history,
            get_runtime_settings,
            update_runtime_settings,
            muse2api_request,
            flow2api_request,
            download_muse2api_extension,
            download_output,
            list_accounts,
            add_account,
            mark_account_bootstrapped,
            update_account_cookie,
            delete_account,
            open_muse_login,
            send_bootstrap_message,
            close_muse_login,
            wake_account_poll,
            bridge_status,
            bridge_heartbeat,
            bridge_pause,
            bridge_stop_all,
            list_prompts,
            add_prompt,
            delete_prompt,
            get_local_services_status,
            get_service_logs,
            clear_service_logs,
            start_local_service,
            stop_local_service,
            restart_local_service,
            start_all_local_services,
            stop_all_local_services,
            prepare_local_video_thumb
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
