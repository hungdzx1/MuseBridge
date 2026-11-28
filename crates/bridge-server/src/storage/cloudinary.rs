use crate::db::StoredFileRow;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::Utc;
use hmac::{Hmac, Mac};
use reqwest::multipart::{Form, Part};
use serde::{Deserialize, Serialize};
use sha1::{Digest as Sha1Digest, Sha1};
use sha2::Sha256;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudinaryUploadToken {
    pub file_id: String,
    pub key: String,
    pub content_type: String,
    pub exp: i64,
}

pub struct CloudinaryStorage {
    pub cloud_name: String,
    pub api_key: String,
    pub api_secret: String,
    pub folder: String,
    public_base_url: String,
    signing_secret: String,
    http: reqwest::Client,
}

impl CloudinaryStorage {
    pub fn new(
        cloud_name: String,
        api_key: String,
        api_secret: String,
        folder: String,
        public_base_url: String,
        signing_secret: String,
    ) -> Self {
        Self {
            cloud_name,
            api_key,
            api_secret,
            folder,
            public_base_url,
            signing_secret,
            http: reqwest::Client::new(),
        }
    }

    pub fn create_upload_proxy_url(
        &self,
        file_id: &str,
        key: &str,
        content_type: &str,
        ttl_secs: i64,
    ) -> String {
        let payload = CloudinaryUploadToken {
            file_id: file_id.to_string(),
            key: key.to_string(),
            content_type: content_type.to_string(),
            exp: Utc::now().timestamp() + ttl_secs,
        };
        let encoded = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&payload).unwrap_or_default());
        let sig = self.sign(&encoded);
        format!(
            "{}/_storage/cloudinary/upload/{}.{}",
            self.public_base_url, encoded, sig
        )
    }

    pub fn verify_upload_token(&self, token: &str) -> Result<CloudinaryUploadToken, String> {
        let (encoded, sig) = token
            .split_once('.')
            .ok_or_else(|| "invalid token format".to_string())?;
        let expected = self.sign(encoded);
        if expected != sig {
            return Err("invalid token signature".to_string());
        }
        let bytes = URL_SAFE_NO_PAD
            .decode(encoded)
            .map_err(|_| "invalid base64 token".to_string())?;
        let payload: CloudinaryUploadToken =
            serde_json::from_slice(&bytes).map_err(|_| "invalid token payload".to_string())?;
        if Utc::now().timestamp() > payload.exp {
            return Err("upload url expired".to_string());
        }
        Ok(payload)
    }

    /// Streams raw bytes directly to Cloudinary signed upload API without saving to disk.
    pub async fn upload_bytes(
        &self,
        key: &str,
        content_type: &str,
        bytes: Vec<u8>,
    ) -> Result<String, String> {
        let resource_type = if content_type.starts_with("video/") || content_type.starts_with("audio/") {
            "video"
        } else if content_type.starts_with("image/") {
            "image"
        } else {
            "raw"
        };

        let timestamp = Utc::now().timestamp();
        let sanitized_public_id = key
            .trim_start_matches('/')
            .replace('.', "_")
            .replace(' ', "_");
        let full_public_id = if self.folder.is_empty() {
            sanitized_public_id
        } else {
            format!("{}/{}", self.folder.trim_matches('/'), sanitized_public_id)
        };

        // Cloudinary signature: SHA1("public_id=<id>&timestamp=<ts><api_secret>")
        let to_sign = format!(
            "public_id={}&timestamp={}{}",
            full_public_id, timestamp, self.api_secret
        );
        let signature = hex::encode(Sha1::digest(to_sign.as_bytes()));

        let filename = key.rsplit('/').next().unwrap_or("upload.bin").to_string();
        let part = Part::bytes(bytes)
            .file_name(filename)
            .mime_str(content_type)
            .unwrap_or_else(|_| Part::bytes(vec![]));

        let form = Form::new()
            .text("api_key", self.api_key.clone())
            .text("timestamp", timestamp.to_string())
            .text("public_id", full_public_id)
            .text("signature", signature)
            .part("file", part);

        let url = format!(
            "https://api.cloudinary.com/v1_1/{}/{}/upload",
            self.cloud_name, resource_type
        );

        let resp = self
            .http
            .post(&url)
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("Cloudinary upload request failed: {e}"))?;

        let status = resp.status();
        let body: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| format!("Invalid Cloudinary JSON response: {e}"))?;

        if !status.is_success() {
            return Err(format!("Cloudinary error ({status}): {body}"));
        }

        body.get("secure_url")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .ok_or_else(|| "Cloudinary response missing secure_url".to_string())
    }

    pub fn create_download_url(&self, row: &StoredFileRow) -> String {
        if let Some(ref url) = row.external_url {
            if !url.is_empty() {
                return url.clone();
            }
        }
        // Fallback before upload completes
        format!(
            "https://res.cloudinary.com/{}/auto/upload/{}",
            self.cloud_name, row.storage_key
        )
    }

    fn sign(&self, data: &str) -> String {
        let mut mac = HmacSha256::new_from_slice(self.signing_secret.as_bytes())
            .expect("HMAC accepts any key length");
        mac.update(data.as_bytes());
        hex::encode(mac.finalize().into_bytes())
    }
}
