use crate::AppState;
use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, Method, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use muse_shared::{ErrorResponse, UpdateRuntimeBridgeSettings};
use std::sync::Arc;
use std::time::Duration;

fn err_json(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(ErrorResponse { error: msg.into() })).into_response()
}

pub async fn get_runtime_settings(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let settings = state
        .db
        .get_runtime_settings_public(&state.default_runtime_secrets());
    (StatusCode::OK, Json(settings)).into_response()
}

pub async fn update_runtime_settings(
    State(state): State<Arc<AppState>>,
    Json(patch): Json<UpdateRuntimeBridgeSettings>,
) -> impl IntoResponse {
    match state
        .db
        .update_runtime_settings(&state.default_runtime_secrets(), &patch)
    {
        Ok(settings) => (StatusCode::OK, Json(settings)).into_response(),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

async fn forward_json(
    state: &AppState,
    method: Method,
    upstream_path: &str,
    body: Option<serde_json::Value>,
    timeout_secs: u64,
) -> Response {
    let sec = state.runtime_secrets();
    if sec.muse2api_url.is_empty() {
        return err_json(
            StatusCode::BAD_REQUEST,
            "Chưa cấu hình MUSE2API_URL trên Bridge Server.",
        );
    }

    let url = format!("{}{}", sec.muse2api_url, upstream_path);
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .build()
    {
        Ok(c) => c,
        Err(e) => return err_json(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    };

    let mut req = client.request(method, &url);
    if !sec.muse2api_key.is_empty() {
        req = req.header("Authorization", format!("Bearer {}", sec.muse2api_key));
    }
    if let Some(json_body) = body {
        req = req.json(&json_body);
    }

    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            return err_json(
                StatusCode::BAD_GATEWAY,
                format!("Không kết nối được tới muse2api ({url}): {e}"),
            );
        }
    };

    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/json")
        .to_string();
    let bytes = resp.bytes().await.unwrap_or_default();

    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .body(Body::from(bytes))
        .unwrap_or_else(|_| err_json(StatusCode::INTERNAL_SERVER_ERROR, "response build failed"))
}

pub async fn health(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let sec = state.runtime_secrets();
    let url = format!("{}/admin/status", sec.muse2api_url);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap_or_default();

    let mut req = client.get(&url);
    if !sec.muse2api_key.is_empty() {
        req = req.header("Authorization", format!("Bearer {}", sec.muse2api_key));
    }

    match req.send().await {
        Ok(resp) if resp.status().is_success() => {
            let data: serde_json::Value = resp.json().await.unwrap_or(serde_json::json!({}));
            (
                StatusCode::OK,
                Json(serde_json::json!({
                    "ok": true,
                    "muse2api_url": sec.muse2api_url,
                    "status": data,
                })),
            )
                .into_response()
        }
        Ok(resp) => {
            let code = resp.status().as_u16();
            let text = resp.text().await.unwrap_or_default();
            (
                StatusCode::OK,
                Json(serde_json::json!({
                    "ok": false,
                    "muse2api_url": sec.muse2api_url,
                    "error": format!("muse2api trả HTTP {code}: {text}"),
                })),
            )
                .into_response()
        }
        Err(e) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "ok": false,
                "muse2api_url": sec.muse2api_url,
                "error": format!("Không kết nối được tới muse2api: {e}"),
            })),
        )
            .into_response(),
    }
}

pub async fn list_accounts(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    forward_json(&state, Method::GET, "/admin/accounts", None, 20).await
}

pub async fn add_account(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    forward_json(&state, Method::POST, "/admin/accounts", Some(body), 30).await
}

pub async fn patch_account(
    State(state): State<Arc<AppState>>,
    Path(aid): Path<String>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    forward_json(
        &state,
        Method::PATCH,
        &format!("/admin/accounts/{aid}"),
        Some(body),
        30,
    )
    .await
}

pub async fn delete_account(
    State(state): State<Arc<AppState>>,
    Path(aid): Path<String>,
) -> impl IntoResponse {
    forward_json(&state, Method::DELETE, &format!("/admin/accounts/{aid}"), None, 30).await
}

pub async fn test_account(
    State(state): State<Arc<AppState>>,
    Path(aid): Path<String>,
) -> impl IntoResponse {
    forward_json(
        &state,
        Method::POST,
        &format!("/admin/accounts/{aid}/test"),
        None,
        120,
    )
    .await
}

pub async fn check_account_quota(
    State(state): State<Arc<AppState>>,
    Path(aid): Path<String>,
) -> impl IntoResponse {
    forward_json(
        &state,
        Method::POST,
        &format!("/admin/accounts/{aid}/quota"),
        None,
        120,
    )
    .await
}

pub async fn check_all_quota(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    forward_json(&state, Method::POST, "/admin/quota", None, 180).await
}

pub async fn test_account_proxy(
    State(state): State<Arc<AppState>>,
    Path(aid): Path<String>,
    body: Option<Json<serde_json::Value>>,
) -> impl IntoResponse {
    forward_json(
        &state,
        Method::POST,
        &format!("/admin/accounts/{aid}/proxy/test"),
        body.map(|b| b.0),
        45,
    )
    .await
}

pub async fn keepalive_all(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    forward_json(&state, Method::POST, "/admin/accounts/keepalive", None, 90).await
}

pub async fn keepalive_one(
    State(state): State<Arc<AppState>>,
    Path(aid): Path<String>,
) -> impl IntoResponse {
    forward_json(
        &state,
        Method::POST,
        &format!("/admin/accounts/{aid}/keepalive"),
        None,
        60,
    )
    .await
}

pub async fn get_generation_queue(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    forward_json(&state, Method::GET, "/admin/generation-queue", None, 15).await
}

pub async fn update_generation_queue(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    forward_json(
        &state,
        Method::PUT,
        "/admin/generation-queue",
        Some(body),
        15,
    )
    .await
}

pub async fn download_extension(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let sec = state.runtime_secrets();
    let url = format!("{}/admin/extension", sec.muse2api_url);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .unwrap_or_default();
    let mut req = client.get(&url);
    if !sec.muse2api_key.is_empty() {
        req = req.header("Authorization", format!("Bearer {}", sec.muse2api_key));
    }
    match req.send().await {
        Ok(resp) if resp.status().is_success() => {
            let bytes = resp.bytes().await.unwrap_or_default();
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/zip")
                .header(
                    header::CONTENT_DISPOSITION,
                    "attachment; filename=\"muse2api-chrome-extension.zip\"",
                )
                .body(Body::from(bytes))
                .unwrap_or_else(|_| err_json(StatusCode::INTERNAL_SERVER_ERROR, "zip failed"))
        }
        Ok(resp) => err_json(
            StatusCode::BAD_GATEWAY,
            format!("Không tải được extension từ muse2api ({})", resp.status()),
        ),
        Err(e) => err_json(
            StatusCode::BAD_GATEWAY,
            format!("Không kết nối được tới muse2api: {e}"),
        ),
    }
}
