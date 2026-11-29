mod auth;
mod config;
mod db;
mod flow2api_client;
mod muse2api_client;
mod routes;
mod storage;
mod worker;

use crate::config::AppConfig;
use crate::db::{Database, RuntimeSecrets};
use crate::storage::StorageProvider;
use axum::{
    extract::DefaultBodyLimit,
    middleware,
    routing::{delete, get, patch, post, put},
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

impl AppState {
    pub fn default_runtime_secrets(&self) -> RuntimeSecrets {
        RuntimeSecrets {
            execution_mode: self.config.execution_mode,
            muse2api_url: self.config.muse2api_url.clone(),
            muse2api_key: self.config.muse2api_key.clone(),
            flow2api_url: self.config.flow2api_url.clone(),
            flow2api_key: self.config.flow2api_key.clone(),
            flow2api_admin_user: self.config.flow2api_admin_user.clone(),
            flow2api_admin_pass: self.config.flow2api_admin_pass.clone(),
            worker_concurrency: self.config.worker_concurrency,
        }
    }

    pub fn runtime_secrets(&self) -> RuntimeSecrets {
        self.db.get_runtime_secrets(&self.default_runtime_secrets())
    }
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

    // Spawn Muse2Api Executor Worker (handles `execution_mode = muse2api` tasks)
    worker::spawn_muse2api_worker(state.clone());

    // Background sweeper: recover commands stuck in running states > claim_timeout_secs
    let sweeper_db = db.clone();
    let timeout_secs = config.claim_timeout_secs;
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(300));
        loop {
            interval.tick().await;
            match sweeper_db.recover_stuck_commands(timeout_secs) {
                Ok(n) if n > 0 => {
                    tracing::warn!("Recovered {n} stuck command(s) back to pending");
                }
                Err(e) => tracing::error!("Stuck command sweeper error: {e}"),
                _ => {}
            }
        }
    });

    // Protected routes requiring `Authorization: Bearer <MUSE_BRIDGE_TOKEN>`
    let protected = Router::new()
        .route(
            "/commands",
            post(routes::commands::create_command).get(routes::commands::list_commands),
        )
        .route(
            "/commands/batch-approve-video",
            post(routes::commands::batch_approve_video),
        )
        .route(
            "/commands/claim-flow-job",
            post(routes::commands::claim_flow_job),
        )
        .route(
            "/commands/clear-history",
            post(routes::commands::clear_history),
        )
        .route(
            "/commands/{id}",
            get(routes::commands::get_command).delete(routes::commands::delete_command),
        )
        .route("/commands/{id}/start", post(routes::commands::start_command))
        .route("/commands/{id}/claim", post(routes::commands::claim_command))
        .route(
            "/commands/{id}/flow-progress",
            post(routes::commands::flow_progress),
        )
        .route(
            "/commands/{id}/flow-finish",
            post(routes::commands::flow_finish),
        )
        .route(
            "/commands/{id}/upload-url",
            post(routes::commands::create_upload_url),
        )
        .route(
            "/commands/{id}/result",
            post(routes::commands::submit_result),
        )
        .route(
            "/commands/{id}/regenerate-images",
            post(routes::commands::regenerate_images),
        )
        .route(
            "/commands/{id}/approve-video",
            post(routes::commands::approve_video),
        )
        .route("/commands/{id}/retry", post(routes::commands::retry_command))
        .route(
            "/commands/{id}/files/{file_id}",
            delete(routes::commands::delete_command_file),
        )
        .route("/bridge/status", get(routes::control::get_status))
        .route("/bridge/heartbeat", post(routes::control::heartbeat))
        .route("/bridge/pause", post(routes::control::pause))
        .route("/bridge/stop-all", post(routes::control::stop_all))
        .route(
            "/bridge/runtime-settings",
            get(routes::muse2api_proxy::get_runtime_settings)
                .put(routes::muse2api_proxy::update_runtime_settings),
        )
        // Authenticated proxy to muse2api admin endpoints
        .route("/muse2api/health", get(routes::muse2api_proxy::health))
        .route(
            "/muse2api/accounts",
            get(routes::muse2api_proxy::list_accounts).post(routes::muse2api_proxy::add_account),
        )
        .route(
            "/muse2api/accounts/keepalive",
            post(routes::muse2api_proxy::keepalive_all),
        )
        .route(
            "/muse2api/accounts/{aid}",
            patch(routes::muse2api_proxy::patch_account)
                .delete(routes::muse2api_proxy::delete_account),
        )
        .route(
            "/muse2api/accounts/{aid}/test",
            post(routes::muse2api_proxy::test_account),
        )
        .route(
            "/muse2api/accounts/{aid}/quota",
            post(routes::muse2api_proxy::check_account_quota),
        )
        .route(
            "/muse2api/accounts/{aid}/proxy/test",
            post(routes::muse2api_proxy::test_account_proxy),
        )
        // Authenticated proxy to flow2api admin endpoints
        .route("/flow2api/health", get(routes::flow2api_proxy::health))
        .route("/flow2api/stats", get(routes::flow2api_proxy::stats))
        .route(
            "/flow2api/tokens",
            get(routes::flow2api_proxy::list_tokens).post(routes::flow2api_proxy::add_token),
        )
        .route(
            "/flow2api/tokens/import",
            post(routes::flow2api_proxy::import_tokens),
        )
        .route(
            "/flow2api/tokens/{tid}",
            delete(routes::flow2api_proxy::delete_token),
        )
        .route(
            "/flow2api/tokens/{tid}/enable",
            post(routes::flow2api_proxy::enable_token),
        )
        .route(
            "/flow2api/tokens/{tid}/disable",
            post(routes::flow2api_proxy::disable_token),
        )
        .route(
            "/flow2api/tokens/{tid}/refresh-credits",
            post(routes::flow2api_proxy::refresh_credits),
        )
        .route(
            "/flow2api/tokens/{tid}/refresh-at",
            post(routes::flow2api_proxy::refresh_at),
        )
        .route(
            "/flow2api/captcha/config",
            get(routes::flow2api_proxy::get_captcha_config)
                .post(routes::flow2api_proxy::update_captcha_config),
        )
        .route(
            "/muse2api/accounts/{aid}/keepalive",
            post(routes::muse2api_proxy::keepalive_one),
        )
        .route(
            "/muse2api/quota",
            post(routes::muse2api_proxy::check_all_quota),
        )
        .route(
            "/muse2api/generation-queue",
            get(routes::muse2api_proxy::get_generation_queue)
                .put(routes::muse2api_proxy::update_generation_queue),
        )
        .route(
            "/muse2api/extension.zip",
            get(routes::muse2api_proxy::download_extension),
        )
        .route_layer(middleware::from_fn_with_state(
            config.bridge_token.clone(),
            auth::require_bearer_token,
        ));

    // Public routes + signed storage proxy routes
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
        .layer(DefaultBodyLimit::max(210 * 1024 * 1024))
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
        "Muse Bridge Server listening on http://{addr} (public: {}, storage: {}, mode: {}, muse2api: {})",
        config.public_base_url,
        config.storage_label(),
        config.execution_mode.as_str(),
        config.muse2api_url,
    );

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind address");
    axum::serve(listener, app).await.expect("Server crashed");
}
