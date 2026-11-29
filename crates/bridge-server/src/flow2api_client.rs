use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct FlowGeneratedMedia {
    pub bytes: Vec<u8>,
    pub content_type: String,
    pub ext: String,
    pub model: String,
    pub gen_ms: u64,
}

#[derive(Clone)]
pub struct Flow2ApiClient {
    base_url: String,
    api_key: String,
    http: reqwest::Client,
}

impl Flow2ApiClient {
    pub fn new(base_url: String, api_key: String) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(900))
            .build()
            .unwrap_or_default();
        Self {
            base_url: base_url.trim().trim_end_matches('/').to_string(),
            api_key,
            http,
        }
    }

    pub fn resolve_image_model(aspect_ratio: Option<&str>) -> String {
        let ar = aspect_ratio.unwrap_or("").trim().to_ascii_lowercase();
        if ar.contains("9:16")
            || ar.contains("9/16")
            || ar.contains("portrait")
            || ar.contains("720x1280")
            || ar.contains("1080x1920")
        {
            "gemini-3.1-flash-image-portrait".to_string()
        } else if ar.contains("1:1") || ar.contains("square") {
            "gemini-3.1-flash-image-square".to_string()
        } else if ar.contains("4:3") || ar.contains("4/3") {
            "gemini-3.1-flash-image-four-three".to_string()
        } else if ar.contains("3:4") || ar.contains("3/4") {
            "gemini-3.1-flash-image-three-four".to_string()
        } else {
            "gemini-3.1-flash-image-landscape".to_string()
        }
    }

    pub fn resolve_video_model(aspect_ratio: Option<&str>, duration: Option<u32>) -> String {
        let dur = duration.unwrap_or(8).clamp(3, 15);
        let ar = aspect_ratio.unwrap_or("").trim().to_ascii_lowercase();
        let orient = if ar.contains("9:16")
            || ar.contains("9/16")
            || ar.contains("portrait")
            || ar.contains("720x1280")
            || ar.contains("1080x1920")
        {
            "portrait"
        } else {
            "landscape"
        };
        format!("omni-1.2-flash-{dur}s-{orient}")
    }

    pub async fn generate_image(
        &self,
        prompt: &str,
        aspect_ratio: Option<&str>,
        ref_images: &[String],
    ) -> Result<FlowGeneratedMedia, String> {
        let model = Self::resolve_image_model(aspect_ratio);
        self.generate_media(&model, prompt, ref_images, false).await
    }

    pub async fn generate_video(
        &self,
        prompt: &str,
        aspect_ratio: Option<&str>,
        duration: Option<u32>,
        ref_images: &[String],
    ) -> Result<FlowGeneratedMedia, String> {
        let model = Self::resolve_video_model(aspect_ratio, duration);
        // Omni 1.2 Flash supports up to 3 reference images
        let capped = if ref_images.len() > 3 {
            &ref_images[..3]
        } else {
            ref_images
        };
        self.generate_media(&model, prompt, capped, true).await
    }

    async fn generate_media(
        &self,
        model: &str,
        prompt: &str,
        ref_images: &[String],
        expect_video: bool,
    ) -> Result<FlowGeneratedMedia, String> {
        let started = Instant::now();
        let content_val: Value = if ref_images.is_empty() {
            json!(prompt)
        } else {
            let mut parts = vec![json!({ "type": "text", "text": prompt })];
            for img in ref_images {
                parts.push(json!({
                    "type": "image_url",
                    "image_url": { "url": img }
                }));
            }
            Value::Array(parts)
        };

        let payload = json!({
            "model": model,
            "messages": [
                {
                    "role": "user",
                    "content": content_val
                }
            ],
            "stream": true
        });

        let url = format!("{}/v1/chat/completions", self.base_url);
        let mut req = self.http.post(&url).json(&payload);
        if !self.api_key.trim().is_empty() {
            req = req.header("Authorization", format!("Bearer {}", self.api_key.trim()));
        }

        let mut resp = req
            .send()
            .await
            .map_err(|e| format!("Gửi yêu cầu tới flow2api thất bại ({url}): {e}"))?;

        let status = resp.status();
        if !status.is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(format!(
                "flow2api từ chối ({status}): {}",
                extract_error_text(&text)
            ));
        }

        // Read SSE stream chunk-by-chunk
        let mut buffer = String::new();
        let mut full_content = String::new();
        let mut last_reasoning = String::new();
        let mut stream_error: Option<String> = None;

        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| format!("Lỗi đọc luồng SSE từ flow2api: {e}"))?
        {
            buffer.push_str(&String::from_utf8_lossy(&chunk));
            while let Some(pos) = buffer.find('\n') {
                let line = buffer[..pos].trim().to_string();
                buffer.drain(..=pos);
                if line.is_empty() || !line.starts_with("data:") {
                    continue;
                }
                let data_str = line[5..].trim();
                if data_str == "[DONE]" {
                    continue;
                }
                if let Ok(val) = serde_json::from_str::<Value>(data_str) {
                    if let Some(err_obj) = val.get("error") {
                        let msg = err_obj
                            .get("message")
                            .and_then(|v| v.as_str())
                            .map(str::to_string)
                            .unwrap_or_else(|| err_obj.to_string());
                        stream_error = Some(msg);
                    }
                    if let Some(delta) = val
                        .get("choices")
                        .and_then(|c| c.get(0))
                        .and_then(|c| c.get("delta"))
                    {
                        if let Some(c) = delta.get("content").and_then(|v| v.as_str()) {
                            full_content.push_str(c);
                        }
                        if let Some(r) = delta.get("reasoning_content").and_then(|v| v.as_str()) {
                            if !r.trim().is_empty() {
                                last_reasoning = r.trim().to_string();
                            }
                        }
                    }
                }
            }
        }

        // Flush any remaining line in buffer
        let tail = buffer.trim();
        if tail.starts_with("data:") {
            let data_str = tail[5..].trim();
            if data_str != "[DONE]" {
                if let Ok(val) = serde_json::from_str::<Value>(data_str) {
                    if let Some(c) = val
                        .get("choices")
                        .and_then(|c| c.get(0))
                        .and_then(|c| c.get("delta"))
                        .and_then(|d| d.get("content"))
                        .and_then(|v| v.as_str())
                    {
                        full_content.push_str(c);
                    }
                }
            }
        }

        if let Some(err) = stream_error {
            return Err(format!("flow2api báo lỗi: {err}"));
        }

        let media_ref = if expect_video {
            extract_video_src(&full_content)
        } else {
            extract_image_src(&full_content)
        };

        let Some(media_ref) = media_ref else {
            let preview = if !full_content.trim().is_empty() {
                full_content.trim().chars().take(240).collect::<String>()
            } else if !last_reasoning.is_empty() {
                last_reasoning.chars().take(240).collect::<String>()
            } else {
                "Không có nội dung trả về từ flow2api".to_string()
            };
            return Err(format!(
                "flow2api không trả về link {} (model {model}): {preview}",
                if expect_video { "video" } else { "ảnh" }
            ));
        };

        let (bytes, content_type, ext) = self.fetch_media_ref(&media_ref, expect_video).await?;
        let gen_ms = started.elapsed().as_millis() as u64;

        Ok(FlowGeneratedMedia {
            bytes,
            content_type,
            ext,
            model: model.to_string(),
            gen_ms,
        })
    }

    async fn fetch_media_ref(
        &self,
        media_ref: &str,
        expect_video: bool,
    ) -> Result<(Vec<u8>, String, String), String> {
        let trimmed = media_ref.trim();
        if trimmed.starts_with("data:") {
            let Some((meta, b64)) = trimmed.split_once(',') else {
                return Err("data URL từ flow2api không hợp lệ".to_string());
            };
            let mime = meta
                .trim_start_matches("data:")
                .split(';')
                .next()
                .unwrap_or(if expect_video { "video/mp4" } else { "image/png" })
                .trim()
                .to_string();
            let bytes = STANDARD
                .decode(b64.trim())
                .map_err(|e| format!("Giải mã base64 từ flow2api thất bại: {e}"))?;
            let ext = ext_from_mime(&mime, expect_video);
            return Ok((bytes, mime, ext));
        }

        let download_url = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            trimmed.to_string()
        } else if trimmed.starts_with('/') {
            format!("{}{}", self.base_url, trimmed)
        } else {
            format!("{}/{}", self.base_url, trimmed)
        };

        let mut req = self.http.get(&download_url);
        if download_url.starts_with(&self.base_url) && !self.api_key.trim().is_empty() {
            req = req.header("Authorization", format!("Bearer {}", self.api_key.trim()));
        }

        let resp = req
            .send()
            .await
            .map_err(|e| format!("Tải media từ flow2api thất bại ({download_url}): {e}"))?;

        if !resp.status().is_success() {
            return Err(format!(
                "Tải media từ flow2api lỗi HTTP {} ({download_url})",
                resp.status()
            ));
        }

        let header_ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.split(';').next().unwrap_or("").trim().to_string())
            .filter(|s| !s.is_empty());

        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Đọc dữ liệu media từ flow2api thất bại: {e}"))?
            .to_vec();

        if bytes.is_empty() {
            return Err("File media tải từ flow2api rỗng (0 bytes)".to_string());
        }

        let content_type = detect_mime(&bytes, header_ct.as_deref(), expect_video);
        let ext = ext_from_mime(&content_type, expect_video);
        Ok((bytes, content_type, ext))
    }
}

fn extract_error_text(raw: &str) -> String {
    if let Ok(v) = serde_json::from_str::<Value>(raw) {
        if let Some(m) = v.get("detail").and_then(|x| x.as_str()) {
            return m.to_string();
        }
        if let Some(m) = v
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|x| x.as_str())
        {
            return m.to_string();
        }
        if let Some(m) = v.get("error").and_then(|x| x.as_str()) {
            return m.to_string();
        }
    }
    raw.trim().chars().take(240).collect()
}

fn extract_image_src(content: &str) -> Option<String> {
    // Markdown image: ![alt](url)
    if let Some(start) = content.find("![") {
        let rest = &content[start..];
        if let Some(open_paren) = rest.find("](") {
            let after = &rest[open_paren + 2..];
            if let Some(close_paren) = after.find(')') {
                let candidate = after[..close_paren].trim();
                if !candidate.is_empty() {
                    return Some(candidate.to_string());
                }
            }
        }
    }
    extract_first_url_or_data(content)
}

fn extract_video_src(content: &str) -> Option<String> {
    // HTML <video ... src='...' or src="...">
    let lower = content.to_ascii_lowercase();
    if let Some(vpos) = lower.find("<video") {
        let rest = &content[vpos..];
        let rest_lower = &lower[vpos..];
        if let Some(spos) = rest_lower.find("src=") {
            let after = rest[spos + 4..].trim_start();
            if let Some(quote) = after.chars().next().filter(|c| *c == '\'' || *c == '"') {
                let inner = &after[1..];
                if let Some(end) = inner.find(quote) {
                    let candidate = inner[..end].trim();
                    if !candidate.is_empty() {
                        return Some(candidate.to_string());
                    }
                }
            }
        }
    }
    extract_first_url_or_data(content)
}

fn extract_first_url_or_data(content: &str) -> Option<String> {
    for prefix in ["data:image/", "data:video/", "https://", "http://", "/tmp/"] {
        if let Some(pos) = content.find(prefix) {
            let rest = &content[pos..];
            let end = rest
                .find(|c: char| c.is_whitespace() || matches!(c, ')' | '\'' | '"' | '<' | '>'))
                .unwrap_or(rest.len());
            let candidate = rest[..end].trim();
            if !candidate.is_empty() {
                return Some(candidate.to_string());
            }
        }
    }
    None
}

fn detect_mime(bytes: &[u8], header_ct: Option<&str>, expect_video: bool) -> String {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return "image/png".to_string();
    }
    if bytes.starts_with(b"\xff\xd8\xff") {
        return "image/jpeg".to_string();
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return "image/webp".to_string();
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        return "video/mp4".to_string();
    }
    if let Some(ct) = header_ct {
        if !ct.is_empty() && ct != "application/octet-stream" {
            return ct.to_string();
        }
    }
    if expect_video {
        "video/mp4".to_string()
    } else {
        "image/png".to_string()
    }
}

fn ext_from_mime(mime: &str, expect_video: bool) -> String {
    match mime.to_ascii_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => "jpg".to_string(),
        "image/png" => "png".to_string(),
        "image/webp" => "webp".to_string(),
        "video/mp4" => "mp4".to_string(),
        "video/webm" => "webm".to_string(),
        _ => {
            if expect_video {
                "mp4".to_string()
            } else {
                "png".to_string()
            }
        }
    }
}
