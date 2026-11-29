use crate::AppState;
use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, Method, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use muse_shared::ErrorResponse;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::sync::Mutex;

#[derive(Default)]
struct CachedAdminSession {
    base_url: String,
    username: String,
    token: String,
}

static FLOW_ADMIN_SESSION: OnceLock<Mutex<CachedAdminSession>> = OnceLock::new();

fn session_cache() -> &'static Mutex<CachedAdminSession> {
    FLOW_ADMIN_SESSION.get_or_init(|| Mutex::new(CachedAdminSession::default()))
}

fn err_json(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(ErrorResponse { error: msg.into() })).into_response()
}

async fn login_flow_admin(
    client: &reqwest::Client,
    base_url: &str,
    username: &str,
    password: &str,
) -> Result<String, String> {
    let url = format!("{base_url}/api/login");
    let resp = client
        .post(&url)
        .json(&serde_json::json!({
            "username": username,
            "password": password,
        }))
        .send()
        .await
        .map_err(|e| format!("Không kết nối được tới flow2api ({url}): {e}"))?;

    let status = resp.status();
    let body: serde_json::Value = resp.json().await.unwrap_or_default();
    if !status.is_success() {
        let detail = body
            .get("detail")
            .and_then(|v| v.as_str())
            .unwrap_or("Đăng nhập admin flow2api thất bại");
        return Err(format!("flow2api login lỗi ({status}): {detail}"));
    }

    body.get("token")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .ok_or_else(|| "flow2api không trả về admin session token".to_string())
}

async fn get_admin_token(
    client: &reqwest::Client,
    base_url: &str,
    username: &str,
    password: &str,
    force_refresh: bool,
) -> Result<String, String> {
    let mut guard = session_cache().lock().await;
    if !force_refresh
        && !guard.token.is_empty()
        && guard.base_url == base_url
        && guard.username == username
    {
        return Ok(guard.token.clone());
    }

    let token = login_flow_admin(client, base_url, username, password).await?;
    guard.base_url = base_url.to_string();
    guard.username = username.to_string();
    guard.token = token.clone();
    Ok(token)
}

async fn forward_admin_json(
    state: &AppState,
    method: Method,
    upstream_path: &str,
    body: Option<serde_json::Value>,
    timeout_secs: u64,
) -> Response {
    let sec = state.runtime_secrets();
    if sec.flow2api_url.is_empty() {
        return err_json(
            StatusCode::BAD_REQUEST,
            "Chưa cấu hình FLOW2API_URL trên Bridge Server.",
        );
    }

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .build()
    {
        Ok(c) => c,
        Err(e) => return err_json(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    };

    let mut token = match get_admin_token(
        &client,
        &sec.flow2api_url,
        &sec.flow2api_admin_user,
        &sec.flow2api_admin_pass,
        false,
    )
    .await
    {
        Ok(t) => t,
        Err(e) => return err_json(StatusCode::BAD_GATEWAY, e),
    };

    let url = format!("{}{}", sec.flow2api_url, upstream_path);

    for attempt in 0..2 {
        let mut req = client
            .request(method.clone(), &url)
            .header("Authorization", format!("Bearer {token}"));
        if let Some(ref json_body) = body {
            req = req.json(json_body);
        }

        let resp = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                return err_json(
                    StatusCode::BAD_GATEWAY,
                    format!("Không kết nối được tới flow2api ({url}): {e}"),
                );
            }
        };

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
            match get_admin_token(
                &client,
                &sec.flow2api_url,
                &sec.flow2api_admin_user,
                &sec.flow2api_admin_pass,
                true,
            )
            .await
            {
                Ok(new_tok) => {
                    token = new_tok;
                    continue;
                }
                Err(e) => return err_json(StatusCode::UNAUTHORIZED, e),
            }
        }

        let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        let content_type = resp
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("application/json")
            .to_string();
        let bytes = resp.bytes().await.unwrap_or_default();

        return Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, content_type)
            .body(Body::from(bytes))
            .unwrap_or_else(|_| {
                err_json(StatusCode::INTERNAL_SERVER_ERROR, "response build failed")
            });
    }

    err_json(StatusCode::BAD_GATEWAY, "flow2api admin request failed")
}

pub async fn health(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let sec = state.runtime_secrets();
    if sec.flow2api_url.is_empty() {
        return (
            StatusCode::OK,
            Json(serde_json::json!({
                "ok": false,
                "flow2api_url": "",
                "error": "Chưa cấu hình FLOW2API_URL",
            })),
        )
            .into_response();
    }

    let url = format!("{}/health", sec.flow2api_url);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap_or_default();

    match client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let data: serde_json::Value = resp.json().await.unwrap_or(serde_json::json!({}));
            (
                StatusCode::OK,
                Json(serde_json::json!({
                    "ok": true,
                    "flow2api_url": sec.flow2api_url,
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
                    "flow2api_url": sec.flow2api_url,
                    "error": format!("flow2api trả HTTP {code}: {text}"),
                })),
            )
                .into_response()
        }
        Err(e) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "ok": false,
                "flow2api_url": sec.flow2api_url,
                "error": format!("Không kết nối được tới flow2api: {e}"),
            })),
        )
            .into_response(),
    }
}

pub async fn stats(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    forward_admin_json(&state, Method::GET, "/api/stats", None, 20).await
}

pub async fn list_tokens(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    forward_admin_json(&state, Method::GET, "/api/tokens", None, 20).await
}

pub async fn add_token(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    forward_admin_json(&state, Method::POST, "/api/tokens", Some(body), 45).await
}

pub async fn import_tokens(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    forward_admin_json(&state, Method::POST, "/api/tokens/import", Some(body), 60).await
}

pub async fn delete_token(
    State(state): State<Arc<AppState>>,
    Path(tid): Path<String>,
) -> impl IntoResponse {
    forward_admin_json(&state, Method::DELETE, &format!("/api/tokens/{tid}"), None, 20).await
}

pub async fn enable_token(
    State(state): State<Arc<AppState>>,
    Path(tid): Path<String>,
) -> impl IntoResponse {
    forward_admin_json(
        &state,
        Method::POST,
        &format!("/api/tokens/{tid}/enable"),
        None,
        20,
    )
    .await
}

pub async fn disable_token(
    State(state): State<Arc<AppState>>,
    Path(tid): Path<String>,
) -> impl IntoResponse {
    forward_admin_json(
        &state,
        Method::POST,
        &format!("/api/tokens/{tid}/disable"),
        None,
        20,
    )
    .await
}

pub async fn refresh_credits(
    State(state): State<Arc<AppState>>,
    Path(tid): Path<String>,
) -> impl IntoResponse {
    forward_admin_json(
        &state,
        Method::POST,
        &format!("/api/tokens/{tid}/refresh-credits"),
        None,
        30,
    )
    .await
}

pub async fn refresh_at(
    State(state): State<Arc<AppState>>,
    Path(tid): Path<String>,
) -> impl IntoResponse {
    forward_admin_json(
        &state,
        Method::POST,
        &format!("/api/tokens/{tid}/refresh-at"),
        None,
        45,
    )
    .await
}

pub async fn get_captcha_config(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    forward_admin_json(&state, Method::GET, "/api/captcha/config", None, 20).await
}

pub async fn update_captcha_config(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    forward_admin_json(&state, Method::POST, "/api/captcha/config", Some(body), 30).await
}
