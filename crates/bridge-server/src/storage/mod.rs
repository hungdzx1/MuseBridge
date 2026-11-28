pub mod cloudinary;
pub mod local;
pub mod r2;

use crate::config::{AppConfig, StorageConfig};
use crate::db::StoredFileRow;
use chrono::{DateTime, Duration, Utc};

pub struct SignedUpload {
    pub upload_url: String,
    pub expires_at: DateTime<Utc>,
}

pub enum StorageProvider {
    R2(r2::R2Storage),
    Cloudinary(cloudinary::CloudinaryStorage),
    Local(local::LocalStorage),
}

impl StorageProvider {
    pub fn from_config(cfg: &AppConfig) -> Self {
        match &cfg.storage {
            StorageConfig::R2 {
                account_id,
                access_key_id,
                secret_access_key,
                bucket,
            } => Self::R2(r2::R2Storage::new(
                account_id.clone(),
                access_key_id.clone(),
                secret_access_key.clone(),
                bucket.clone(),
            )),
            StorageConfig::Cloudinary {
                cloud_name,
                api_key,
                api_secret,
                folder,
            } => Self::Cloudinary(cloudinary::CloudinaryStorage::new(
                cloud_name.clone(),
                api_key.clone(),
                api_secret.clone(),
                folder.clone(),
                cfg.public_base_url.clone(),
                cfg.bridge_token.clone(),
            )),
            StorageConfig::Local { storage_dir } => Self::Local(local::LocalStorage::new(
                storage_dir.clone(),
                cfg.public_base_url.clone(),
                cfg.bridge_token.clone(),
            )),
        }
    }

    /// Generates an upload URL valid for 15 minutes.
    pub fn create_upload_url(
        &self,
        file_id: &str,
        key: &str,
        content_type: &str,
    ) -> SignedUpload {
        let ttl = Duration::minutes(15);
        let expires_at = Utc::now() + ttl;
        let upload_url = match self {
            Self::R2(s) => s.presign_put(key, content_type, 900),
            Self::Cloudinary(s) => s.create_upload_proxy_url(file_id, key, content_type, 900),
            Self::Local(s) => s.create_upload_url(key, 900),
        };
        SignedUpload {
            upload_url,
            expires_at,
        }
    }

    /// Generates a fresh download URL valid for 60 minutes.
    pub fn create_download_url(&self, row: &StoredFileRow) -> String {
        match self {
            Self::R2(s) => s.presign_get(&row.storage_key, 3600),
            Self::Cloudinary(s) => s.create_download_url(row),
            Self::Local(s) => s.create_download_url(&row.storage_key, 3600),
        }
    }
}
