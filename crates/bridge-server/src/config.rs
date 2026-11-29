use muse_shared::ExecutionMode;
use std::env;

#[derive(Debug, Clone)]
pub enum StorageConfig {
    R2 {
        account_id: String,
        access_key_id: String,
        secret_access_key: String,
        bucket: String,
    },
    Cloudinary {
        cloud_name: String,
        api_key: String,
        api_secret: String,
        folder: String,
    },
    Local {
        storage_dir: String,
    },
}

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub host: String,
    pub port: u16,
    pub public_base_url: String,
    pub poll_interval_minutes: u32,
    pub database_path: String,
    pub bridge_token: String,
    pub claim_timeout_secs: i64,
    pub max_file_size_bytes: u64,
    pub storage: StorageConfig,
    pub execution_mode: ExecutionMode,
    pub muse2api_url: String,
    pub muse2api_key: String,
    pub flow2api_url: String,
    pub flow2api_key: String,
    pub flow2api_admin_user: String,
    pub flow2api_admin_pass: String,
    pub worker_concurrency: u32,
}

impl AppConfig {
    pub fn from_env() -> Self {
        let _ = dotenvy::dotenv();

        let host = env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
        let port = env::var("PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(8080);

        let raw_base = env::var("PUBLIC_BASE_URL")
            .unwrap_or_else(|_| format!("http://127.0.0.1:{port}"));
        let trimmed_base = raw_base.trim().trim_end_matches('/');
        let public_base_url = if trimmed_base.starts_with("http://") || trimmed_base.starts_with("https://") {
            trimmed_base.to_string()
        } else {
            format!("https://{trimmed_base}")
        };

        let poll_interval_minutes = env::var("POLL_INTERVAL_MINUTES")
            .ok()
            .and_then(|v| v.parse::<u32>().ok())
            .unwrap_or(5);

        let database_path =
            env::var("DATABASE_PATH").unwrap_or_else(|_| "./data/bridge.db".to_string());

        let bridge_token = env::var("MUSE_BRIDGE_TOKEN").unwrap_or_else(|_| {
            tracing::warn!(
                "MUSE_BRIDGE_TOKEN is not set! Using insecure dev token. Set MUSE_BRIDGE_TOKEN in production."
            );
            "dev_muse_bridge_token_please_change_32chars".to_string()
        });

        let claim_timeout_secs = env::var("CLAIM_TIMEOUT_SECS")
            .ok()
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(7200);

        let execution_mode = env::var("EXECUTION_MODE")
            .ok()
            .and_then(|v| ExecutionMode::from_str(&v))
            .unwrap_or(ExecutionMode::Muse2Api);

        let muse2api_url = env::var("MUSE2API_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:18610".to_string())
            .trim()
            .trim_end_matches('/')
            .to_string();

        let muse2api_key = env::var("MUSE2API_KEY").unwrap_or_default();

        let flow2api_url = env::var("FLOW2API_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:8000".to_string())
            .trim()
            .trim_end_matches('/')
            .to_string();

        let flow2api_key = env::var("FLOW2API_KEY").unwrap_or_else(|_| "han1234".to_string());
        let flow2api_admin_user =
            env::var("FLOW2API_ADMIN_USER").unwrap_or_else(|_| "admin".to_string());
        let flow2api_admin_pass =
            env::var("FLOW2API_ADMIN_PASS").unwrap_or_else(|_| "admin".to_string());

        let worker_concurrency = env::var("WORKER_CONCURRENCY")
            .ok()
            .and_then(|v| v.parse::<u32>().ok())
            .unwrap_or(2)
            .clamp(1, 16);

        let backend = env::var("STORAGE_BACKEND")
            .unwrap_or_else(|_| "local".to_string())
            .to_lowercase();

        let storage = match backend.as_str() {
            "r2" => StorageConfig::R2 {
                account_id: env::var("R2_ACCOUNT_ID")
                    .expect("R2_ACCOUNT_ID is required when STORAGE_BACKEND=r2"),
                access_key_id: env::var("R2_ACCESS_KEY_ID")
                    .expect("R2_ACCESS_KEY_ID is required when STORAGE_BACKEND=r2"),
                secret_access_key: env::var("R2_SECRET_ACCESS_KEY")
                    .expect("R2_SECRET_ACCESS_KEY is required when STORAGE_BACKEND=r2"),
                bucket: env::var("R2_BUCKET")
                    .expect("R2_BUCKET is required when STORAGE_BACKEND=r2"),
            },
            "cloudinary" => StorageConfig::Cloudinary {
                cloud_name: env::var("CLOUDINARY_CLOUD_NAME")
                    .expect("CLOUDINARY_CLOUD_NAME is required when STORAGE_BACKEND=cloudinary"),
                api_key: env::var("CLOUDINARY_API_KEY")
                    .expect("CLOUDINARY_API_KEY is required when STORAGE_BACKEND=cloudinary"),
                api_secret: env::var("CLOUDINARY_API_SECRET")
                    .expect("CLOUDINARY_API_SECRET is required when STORAGE_BACKEND=cloudinary"),
                folder: env::var("CLOUDINARY_FOLDER")
                    .unwrap_or_else(|_| "muse-bridge".to_string()),
            },
            _ => StorageConfig::Local {
                storage_dir: env::var("LOCAL_STORAGE_DIR")
                    .unwrap_or_else(|_| "./data/files".to_string()),
            },
        };

        Self {
            host,
            port,
            public_base_url,
            poll_interval_minutes,
            database_path,
            bridge_token,
            claim_timeout_secs,
            max_file_size_bytes: 200 * 1024 * 1024, // 200 MB per BE-REQUIREMENTS v1.1
            storage,
            execution_mode,
            muse2api_url,
            muse2api_key,
            flow2api_url,
            flow2api_key,
            flow2api_admin_user,
            flow2api_admin_pass,
            worker_concurrency,
        }
    }

    pub fn storage_label(&self) -> &'static str {
        match self.storage {
            StorageConfig::R2 { .. } => "Cloudflare R2",
            StorageConfig::Cloudinary { .. } => "Cloudinary",
            StorageConfig::Local { .. } => "Local Disk (Dev)",
        }
    }
}
