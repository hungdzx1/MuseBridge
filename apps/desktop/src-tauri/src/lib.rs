mod accounts;
mod bridge_client;
mod config;
mod onboarding;
mod prompts;

use accounts::{CreateAccountPayload, MuseAccount};
use bridge_client::{BatchInputItem, BatchSubmitSummary};
use config::DesktopSettings;
use muse_shared::{BridgeControlState, CommandRecord, HealthResponse};
use onboarding::WakeAccountResult;
use prompts::{CreatePromptPayload, SavedPrompt};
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
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { .. } = event {
                    let app = window.app_handle().clone();
                    // Best-effort synchronous wait (max 1.5s) to pause Bridge Server immediately on app close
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
