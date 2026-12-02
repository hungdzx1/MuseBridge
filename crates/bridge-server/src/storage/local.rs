use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::path::{Path, PathBuf};

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalSignedToken {
    pub key: String,
    pub op: String, // "put" | "get"
    pub exp: i64,
}

pub struct LocalStorage {
    storage_dir: PathBuf,
    public_base_url: String,
    signing_secret: String,
}

impl LocalStorage {
    pub fn new(storage_dir: String, public_base_url: String, signing_secret: String) -> Self {
        let dir = PathBuf::from(storage_dir);
        let _ = std::fs::create_dir_all(&dir);
        Self {
            storage_dir: dir,
            public_base_url,
            signing_secret,
        }
    }

    pub fn create_upload_url(&self, key: &str, ttl_secs: i64) -> String {
        let token = self.make_token(key, "put", ttl_secs);
        format!("{}/_storage/local/upload/{}", self.public_base_url, token)
    }

    pub fn create_download_url(&self, key: &str, ttl_secs: i64) -> String {
        let token = self.make_token(key, "get", ttl_secs);
        format!("{}/_storage/local/download/{}", self.public_base_url, token)
    }

    pub fn verify_token(&self, token: &str, expected_op: &str) -> Result<LocalSignedToken, String> {
        let (encoded, sig) = token
            .split_once('.')
            .ok_or_else(|| "invalid token".to_string())?;
        if self.sign(encoded) != sig {
            return Err("invalid signature".to_string());
        }
        let bytes = URL_SAFE_NO_PAD
            .decode(encoded)
            .map_err(|_| "invalid base64".to_string())?;
        let payload: LocalSignedToken =
            serde_json::from_slice(&bytes).map_err(|_| "invalid payload".to_string())?;
        if payload.op != expected_op {
            return Err("operation mismatch".to_string());
        }
        if Utc::now().timestamp() > payload.exp {
            return Err("url expired".to_string());
        }
        Ok(payload)
    }

    pub fn resolve_safe_path(&self, key: &str) -> Result<PathBuf, String> {
        let clean = key.trim_start_matches('/');
        if clean.contains("..") || Path::new(clean).is_absolute() {
            return Err("invalid storage key".to_string());
        }
        Ok(self.storage_dir.join(clean))
    }

    fn make_token(&self, key: &str, op: &str, ttl_secs: i64) -> String {
        let now = Utc::now().timestamp();
        // Bucket `get` expiration to stable 1-hour boundaries so polling `/commands`
        // returns an identical URL instead of resetting `<video src=...>` every poll!
        let exp = if op == "get" {
            let bucket = 3600i64;
            let raw = now + ttl_secs.max(bucket);
            ((raw + bucket - 1) / bucket) * bucket
        } else {
            now + ttl_secs
        };
        let payload = LocalSignedToken {
            key: key.to_string(),
            op: op.to_string(),
            exp,
        };
        let encoded = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&payload).unwrap_or_default());
        let sig = self.sign(&encoded);
        format!("{encoded}.{sig}")
    }

    fn sign(&self, data: &str) -> String {
        let mut mac = HmacSha256::new_from_slice(self.signing_secret.as_bytes())
            .expect("HMAC accepts any key length");
        mac.update(data.as_bytes());
        hex::encode(mac.finalize().into_bytes())
    }
}
