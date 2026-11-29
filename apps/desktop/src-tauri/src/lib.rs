mod accounts;
mod bridge_client;
mod config;
mod local_flow;
mod onboarding;
mod prompts;

use accounts::{CreateAccountPayload, MuseAccount};
use bridge_client::{BatchInputItem, BatchSubmitSummary};
use config::DesktopSettings;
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            local_flow::start_local_flow2api();
            local_flow::spawn_local_flow_worker(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { .. } = event {
                    local_flow::stop_local_flow2api();
                    let app = window.app_handle().clone();
                    let _ = tauri::async_runtime::block_on(async move {
                        let _ = tokio::time::timeout(
                            std::time::Duration::from_millis(1500),
                            bridge_client::send_bridge_control(&app, "pause"),
                        )
                        .await;
                    });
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
            delete_prompt
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
