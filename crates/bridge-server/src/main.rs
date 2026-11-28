mod auth;
mod config;
mod db;
mod routes;
mod storage;

use crate::config::AppConfig;
use crate::db::Database;
use crate::storage::StorageProvider;
use axum::{
    extract::DefaultBodyLimit,
    middleware,
    routing::{get, post, put},
    Router,
};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tower_http::cors::{Any, CorsLayer};
use tower_http::trace::TraceLayer;

pub struct AppState {
    pub config: AppConfig,
    pub db: Database,
    pub storage: StorageProvider,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "muse_bridge_server=info,tower_http=info".into()),
        )
        .init();

    let config = AppConfig::from_env();
    let db = Database::open(&config.database_path).expect("Failed to initialize SQLite database");
    let storage = StorageProvider::from_config(&config);

    let state = Arc::new(AppState {
        config: config.clone(),
        db: db.clone(),
        storage,
    });

    // Background sweeper: recover commands stuck in `processing` > claim_timeout_secs (default 2h)
    let sweeper_db = db.clone();
    let timeout_secs = config.claim_timeout_secs;
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(300));
        loop {
            interval.tick().await;
            match sweeper_db.recover_stuck_commands(timeout_secs) {
                Ok(n) if n > 0 => {
                    tracing::warn!("Recovered {n} stuck processing command(s) back to pending");
                }
                Err(e) => tracing::error!("Stuck command sweeper error: {e}"),
                _ => {}
            }
        }
    });

    // Protected /commands & /bridge routes requiring `Authorization: Bearer <MUSE_BRIDGE_TOKEN>`
    let protected = Router::new()
        .route(
            "/commands",
            post(routes::commands::create_command).get(routes::commands::list_commands),
        )
        .route("/commands/{id}/claim", post(routes::commands::claim_command))
        .route(
            "/commands/{id}/upload-url",
            post(routes::commands::create_upload_url),
        )
        .route(
            "/commands/{id}/result",
            post(routes::commands::submit_result),
        )
        .route("/bridge/status", get(routes::control::get_status))
        .route("/bridge/heartbeat", post(routes::control::heartbeat))
        .route("/bridge/pause", post(routes::control::pause))
        .route("/bridge/stop-all", post(routes::control::stop_all))
        .route_layer(middleware::from_fn_with_state(
            config.bridge_token.clone(),
            auth::require_bearer_token,
        ));

    // Public routes + signed storage proxy routes (authenticated by HMAC token in URL)
    let app = Router::new()
        .route("/healthz", get(routes::health::healthz))
        .route("/muse-bootstrap.md", get(routes::bootstrap::muse_bootstrap_md))
        .route(
            "/_storage/cloudinary/upload/{token}",
            put(routes::storage_proxy::cloudinary_upload),
        )
        .route(
            "/_storage/local/upload/{token}",
            put(routes::storage_proxy::local_upload),
        )
        .route(
            "/_storage/local/download/{token}",
            get(routes::storage_proxy::local_download),
        )
        .merge(protected)
        .with_state(state)
        .layer(DefaultBodyLimit::max(210 * 1024 * 1024)) // allow up to 200MB uploads + overhead
        .layer(
            CorsLayer::new()
                .allow_origin(Any)
                .allow_methods(Any)
                .allow_headers(Any),
        )
        .layer(TraceLayer::new_for_http());

    let addr: SocketAddr = format!("{}:{}", config.host, config.port)
        .parse()
        .expect("Invalid HOST:PORT");

    tracing::info!(
        "Muse Bridge Server listening on http://{addr} (public: {}, storage: {})",
        config.public_base_url,
        config.storage_label()
    );

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");

    axum::serve(listener, app).await.expect("Server error");
}
