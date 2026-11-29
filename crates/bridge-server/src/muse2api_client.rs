use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Debug, Default, Clone)]
pub struct CategorizedRefs {
    pub images: Vec<String>,
    pub videos: Vec<String>,
    pub audios: Vec<String>,
    pub files: Vec<String>,
}

impl CategorizedRefs {
    pub fn push(&mut self, content_type: &str, bytes: &[u8]) {
        let mime = if content_type.trim().is_empty() {
            "application/octet-stream"
        } else {
            content_type.split(';').next().unwrap_or("application/octet-stream").trim()
        };
        let data_url = format!("data:{mime};base64,{}", STANDARD.encode(bytes));
        let lower = mime.to_ascii_lowercase();
        if lower.starts_with("image/") {
            self.images.push(data_url);
        } else if lower.starts_with("video/") {
            self.videos.push(data_url);
        } else if lower.starts_with("audio/") {
            self.audios.push(data_url);
        } else {
            self.files.push(data_url);
        }
    }

    pub fn apply_to_payload(&self, obj: &mut serde_json::Map<String, Value>) {
        if !self.images.is_empty() {
            obj.insert("images".into(), json!(self.images));
        }
        if !self.videos.is_empty() {
            obj.insert("videos".into(), json!(self.videos));
        }
        if !self.audios.is_empty() {
            obj.insert("audios".into(), json!(self.audios));
        }
        if !self.files.is_empty() {
            obj.insert("files".into(), json!(self.files));
        }
    }
}

#[derive(Debug, Clone)]
pub struct Muse2ApiTaskPoll {
    pub status: String, // queued | processing | completed | failed
    pub progress: u32,
    pub filename: Option<String>,
    pub account: Option<String>,
    pub queue_ms: Option<u64>,
    pub gen_ms: Option<u64>,
    pub error: Option<String>,
}

#[derive(Clone)]
pub struct Muse2ApiClient {
    base_url: String,
    api_key: String,
    http: reqwest::Client,
}

impl Muse2ApiClient {
    pub fn new(base_url: String, api_key: String) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(120))
            .build()
            .unwrap_or_default();
        Self {
            base_url: base_url.trim().trim_end_matches('/').to_string(),
            api_key,
            http,
        }
    }

    fn auth_header(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        if self.api_key.trim().is_empty() {
            req
        } else {
            req.header("Authorization", format!("Bearer {}", self.api_key.trim()))
        }
    }

    pub async fn submit_image_task(
        &self,
        prompt: &str,
        aspect_ratio: Option<&str>,
        refs: &CategorizedRefs,
        idempotency_key: &str,
        raw_prompt: bool,
    ) -> Result<String, String> {
        let mut map = serde_json::Map::new();
        map.insert("prompt".into(), json!(prompt));
        map.insert("model".into(), json!("muse-image"));
        map.insert("response_format".into(), json!("url"));
        if raw_prompt {
            map.insert("raw_prompt".into(), json!(true));
        }
        if let Some(sz) = aspect_ratio.filter(|s| !s.trim().is_empty()) {
            map.insert("size".into(), json!(sz.trim()));
        }
        refs.apply_to_payload(&mut map);

        let url = format!("{}/v1/images/tasks", self.base_url);
        let resp = self
            .auth_header(self.http.post(&url))
            .header("Idempotency-Key", idempotency_key)
            .json(&Value::Object(map))
            .send()
            .await
            .map_err(|e| format!("Gửi lệnh tạo ảnh tới muse2api thất bại: {e}"))?;

        let status = resp.status();
        let body: Value = resp
            .json()
            .await
            .unwrap_or_else(|_| json!({ "detail": "invalid json" }));

        if !status.is_success() {
            let msg = extract_error_message(&body)
                .unwrap_or_else(|| format!("HTTP {status}: {body}"));
            return Err(format!("muse2api từ chối tạo ảnh: {msg}"));
        }

        body.get("id")
            .or_else(|| body.get("task_id"))
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .ok_or_else(|| format!("muse2api không trả task_id ảnh: {body}"))
    }

    pub async fn poll_image_task(&self, task_id: &str) -> Result<Muse2ApiTaskPoll, String> {
        let url = format!("{}/v1/images/tasks/{task_id}", self.base_url);
        let resp = self
            .auth_header(self.http.get(&url))
            .send()
            .await
            .map_err(|e| format!("Poll trạng thái ảnh thất bại: {e}"))?;

        let status = resp.status();
        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("JSON phản hồi ảnh không hợp lệ: {e}"))?;

        if !status.is_success() {
            let msg = extract_error_message(&body).unwrap_or_else(|| body.to_string());
            return Err(format!("Poll ảnh lỗi ({status}): {msg}"));
        }

        Ok(parse_task_poll(&body))
    }

    pub async fn submit_video_task(
        &self,
        prompt: &str,
        duration: Option<u32>,
        aspect_ratio: Option<&str>,
        refs: &CategorizedRefs,
        raw_prompt: bool,
    ) -> Result<String, String> {
        let mut map = serde_json::Map::new();
        map.insert("prompt".into(), json!(prompt));
        map.insert("model".into(), json!("muse-video"));
        if raw_prompt {
            map.insert("raw_prompt".into(), json!(true));
        }
        if let Some(d) = duration.filter(|&v| v > 0) {
            map.insert("duration".into(), json!(d));
        }
        if let Some(sz) = aspect_ratio.filter(|s| !s.trim().is_empty()) {
            map.insert("size".into(), json!(sz.trim()));
        }
        refs.apply_to_payload(&mut map);

        let url = format!("{}/v1/videos", self.base_url);
        let resp = self
            .auth_header(self.http.post(&url))
            .json(&Value::Object(map))
            .send()
            .await
            .map_err(|e| format!("Gửi lệnh tạo video tới muse2api thất bại: {e}"))?;

        let status = resp.status();
        let body: Value = resp
            .json()
            .await
            .unwrap_or_else(|_| json!({ "detail": "invalid json" }));

        if !status.is_success() {
            let msg = extract_error_message(&body)
                .unwrap_or_else(|| format!("HTTP {status}: {body}"));
            return Err(format!("muse2api từ chối tạo video: {msg}"));
        }

        body.get("id")
            .or_else(|| body.get("task_id"))
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .ok_or_else(|| format!("muse2api không trả task_id video: {body}"))
    }

    pub async fn poll_video_task(&self, task_id: &str) -> Result<Muse2ApiTaskPoll, String> {
        let url = format!("{}/v1/videos/{task_id}", self.base_url);
        let resp = self
            .auth_header(self.http.get(&url))
            .send()
            .await
            .map_err(|e| format!("Poll trạng thái video thất bại: {e}"))?;

        let status = resp.status();
        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("JSON phản hồi video không hợp lệ: {e}"))?;

        if !status.is_success() {
            let msg = extract_error_message(&body).unwrap_or_else(|| body.to_string());
            return Err(format!("Poll video lỗi ({status}): {msg}"));
        }

        Ok(parse_task_poll(&body))
    }

    pub async fn download_media(&self, filename: &str) -> Result<(Vec<u8>, String), String> {
        let safe = filename.trim_start_matches('/');
        let url = format!("{}/v1/media/{safe}", self.base_url);
        let resp = self
            .http
            .get(&url)
            .timeout(Duration::from_secs(180))
            .send()
            .await
            .map_err(|e| format!("Tải media {safe} từ muse2api thất bại: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!(
                "Tải media {safe} từ muse2api lỗi HTTP {}",
                resp.status()
            ));
        }

        let ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.split(';').next().unwrap_or(s).trim().to_string())
            .unwrap_or_else(|| guess_mime_from_filename(safe).to_string());

        let bytes = resp
            .bytes()
            .await
            .map(|b| b.to_vec())
            .map_err(|e| format!("Đọc dữ liệu media {safe} thất bại: {e}"))?;

        Ok((bytes, ct))
    }
}

fn extract_error_message(body: &Value) -> Option<String> {
    if let Some(s) = body.get("detail").and_then(|v| v.as_str()) {
        return Some(s.to_string());
    }
    if let Some(s) = body.get("error").and_then(|v| v.as_str()) {
        return Some(s.to_string());
    }
    if let Some(s) = body
        .get("error")
        .and_then(|v| v.get("message"))
        .and_then(|v| v.as_str())
    {
        return Some(s.to_string());
    }
    None
}

fn parse_task_poll(body: &Value) -> Muse2ApiTaskPoll {
    let raw_status = body
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("processing");
    let status = match raw_status {
        "succeeded" | "success" | "done" | "completed" => "completed",
        "failed" | "error" | "cancelled" => "failed",
        "queued" => "queued",
        _ => "processing",
    }
    .to_string();

    let progress = body
        .get("progress")
        .and_then(|v| v.as_u64())
        .unwrap_or(0)
        .min(100) as u32;

    let filename = body
        .get("result")
        .and_then(|r| r.get("filename"))
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .or_else(|| {
            body.get("url")
                .and_then(|v| v.as_str())
                .and_then(|u| u.rsplit('/').next())
                .filter(|s| !s.is_empty())
                .map(str::to_string)
        });

    let account = body
        .get("account")
        .and_then(|v| v.as_str())
        .map(str::to_string);

    let queue_ms = body
        .get("queue_elapsed")
        .and_then(|v| v.as_f64())
        .map(|s| (s.max(0.0) * 1000.0) as u64);

    let gen_ms = body
        .get("generation_elapsed")
        .and_then(|v| v.as_f64())
        .map(|s| (s.max(0.0) * 1000.0) as u64);

    let error = body
        .get("error")
        .and_then(|v| v.as_str())
        .map(str::to_string);

    Muse2ApiTaskPoll {
        status,
        progress,
        filename,
        account,
        queue_ms,
        gen_ms,
        error,
    }
}

fn guess_mime_from_filename(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".mp4") {
        "video/mp4"
    } else if lower.ends_with(".webm") {
        "video/webm"
    } else {
        "application/octet-stream"
    }
}
