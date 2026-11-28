use axum::Json;
use muse_shared::HealthResponse;

pub async fn healthz() -> Json<HealthResponse> {
    Json(HealthResponse { ok: true })
}
