use crate::AppState;
use axum::{
    extract::State,
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use muse_shared::ErrorResponse;
use std::sync::Arc;

fn err_json(status: StatusCode, msg: impl Into<String>) -> axum::response::Response {
    (status, Json(ErrorResponse { error: msg.into() })).into_response()
}

pub async fn get_status(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match state.db.get_bridge_state(600) {
        Ok(s) => (StatusCode::OK, Json(s)).into_response(),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn heartbeat(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match state.db.touch_heartbeat() {
        Ok(s) => (StatusCode::OK, Json(s)).into_response(),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn pause(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match state.db.set_bridge_control(false, false) {
        Ok(s) => (StatusCode::OK, Json(s)).into_response(),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}

pub async fn stop_all(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match state.db.set_bridge_control(false, true) {
        Ok(s) => (StatusCode::OK, Json(s)).into_response(),
        Err(e) => err_json(StatusCode::INTERNAL_SERVER_ERROR, e),
    }
}
