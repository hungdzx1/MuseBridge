use crate::config::load_settings;
use base64::{engine::general_purpose::STANDARD, Engine};
use muse_shared::{CommandRecord, CommandStatus, FileDirection, FileStage, UploadUrlRequest, UploadUrlResponse};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tokio::sync::Mutex as AsyncMutex;

pub const LOCAL_FLOW_URL: &str = "http://127.0.0.1:8000";
const DEFAULT_FLOW_API_KEY: &str = "han1234";
const DEFAULT_FLOW_ADMIN_USER: &str = "admin";
const DEFAULT_FLOW_ADMIN_PASS: &str = "admin";

static FLOW_CHILD: OnceLock<Mutex<Option<Child>>> = OnceLock::new();
static LOCAL_ADMIN_TOKEN: OnceLock<AsyncMutex<String>> = OnceLock::new();

fn child_slot() -> &'static Mutex<Option<Child>> {
    FLOW_CHILD.get_or_init(|| Mutex::new(None))
}

fn admin_token_slot() -> &'static AsyncMutex<String> {
    LOCAL_ADMIN_TOKEN.get_or_init(|| AsyncMutex::new(String::new()))
}

fn find_flow2api_dir() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("services").join("flow2api"));
        candidates.push(cwd.join("..").join("..").join("services").join("flow2api"));
        candidates.push(cwd.join("..").join("..").join("..").join("services").join("flow2api"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("services").join("flow2api"));
            candidates.push(dir.join("..").join("..").join("services").join("flow2api"));
            candidates.push(dir.join("..").join("..").join("..").join("services").join("flow2api"));
            candidates.push(
                dir.join("..")
                    .join("..")
                    .join("..")
                    .join("..")
                    .join("services")
                    .join("flow2api"),
            );
        }
    }
    // Compile-time workspace fallback for `tauri dev`
    let manifest_flow = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("..")
        .join("services")
        .join("flow2api");
    candidates.push(manifest_flow);

    for p in candidates {
        if p.join("main.py").is_file() {
            return Some(p.canonicalize().unwrap_or(p));
        }
    }
    None
}

pub fn start_local_flow2api() {
    let Ok(mut guard) = child_slot().lock() else {
        return;
    };
    if let Some(ref mut ch) = *guard {
        if let Ok(None) = ch.try_wait() {
            return; // already running
        }
    }

    let Some(flow_dir) = find_flow2api_dir() else {
        eprintln!("[local_flow] Không tìm thấy thư mục services/flow2api");
        return;
    };

    let venv_python = if cfg!(windows) {
        flow_dir.join(".venv").join("Scripts").join("python.exe")
    } else {
        flow_dir.join(".venv").join("bin").join("python")
    };
    let python_exe = if venv_python.is_file() {
        venv_python
    } else {
        PathBuf::from("python")
    };

    let mut cmd = Command::new(&python_exe);
    cmd.arg("main.py")
        .current_dir(&flow_dir)
        .env("HOST", "127.0.0.1")
        .env("PORT", "8000")
        .env("PYTHONUNBUFFERED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    match cmd.spawn() {
        Ok(child) => {
            *guard = Some(child);
        }
        Err(e) => {
            eprintln!("[local_flow] Không khởi động được flow2api local: {e}");
        }
    }
}

pub fn stop_local_flow2api() {
    if let Ok(mut guard) = child_slot().lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

async fn login_local_admin(client: &reqwest::Client) -> Result<String, String> {
    let resp = client
        .post(format!("{LOCAL_FLOW_URL}/api/login"))
        .json(&json!({
            "username": DEFAULT_FLOW_ADMIN_USER,
            "password": DEFAULT_FLOW_ADMIN_PASS,
        }))
        .send()
        .await
        .map_err(|e| format!("flow2api local chưa sẵn sàng ({LOCAL_FLOW_URL}): {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Đăng nhập flow2api local lỗi HTTP {}", resp.status()));
    }
    let body: Value = resp.json().await.unwrap_or_default();
    body.get("token")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .ok_or_else(|| "flow2api local không trả admin token".to_string())
}

async fn get_local_admin_token(client: &reqwest::Client, force: bool) -> Result<String, String> {
    let mut guard = admin_token_slot().lock().await;
    if !force && !guard.is_empty() {
        return Ok(guard.clone());
    }
    let tok = login_local_admin(client).await?;
    *guard = tok.clone();
    Ok(tok)
}

pub async fn local_flow2api_request(
    method: &str,
    path: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    // Ensure process is started if it died
    start_local_flow2api();

    let clean_path = path.trim_start_matches('/');
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .unwrap_or_default();

    if clean_path == "health" {
        match client.get(format!("{LOCAL_FLOW_URL}/health")).send().await {
            Ok(resp) if resp.status().is_success() => {
                let data: Value = resp.json().await.unwrap_or(json!({}));
                return Ok(json!({
                    "ok": true,
                    "flow2api_url": format!("{LOCAL_FLOW_URL} (Local)"),
                    "status": data,
                }));
            }
            Ok(resp) => {
                return Ok(json!({
                    "ok": false,
                    "flow2api_url": format!("{LOCAL_FLOW_URL} (Local)"),
                    "error": format!("flow2api local trả HTTP {}", resp.status()),
                }));
            }
            Err(e) => {
                return Ok(json!({
                    "ok": false,
                    "flow2api_url": format!("{LOCAL_FLOW_URL} (Local)"),
                    "error": format!("flow2api local đang khởi động hoặc chưa chạy: {e}"),
                }));
            }
        }
    }

    let upstream_path = if clean_path.starts_with("api/") {
        format!("/{clean_path}")
    } else {
        format!("/api/{clean_path}")
    };

    let m = reqwest::Method::from_bytes(method.trim().to_ascii_uppercase().as_bytes())
        .map_err(|_| format!("HTTP method không hợp lệ: {method}"))?;

    let mut token = get_local_admin_token(&client, false).await?;
    let url = format!("{LOCAL_FLOW_URL}{upstream_path}");

    for attempt in 0..2 {
        let mut req = client
            .request(m.clone(), &url)
            .header("Authorization", format!("Bearer {token}"));
        if let Some(ref b) = body {
            req = req.json(b);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("Lỗi gọi flow2api local ({url}): {e}"))?;

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
            token = get_local_admin_token(&client, true).await?;
            continue;
        }

        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        let parsed = serde_json::from_str::<Value>(&text).unwrap_or_else(|_| json!({ "raw": text }));
        if !status.is_success() {
            let msg = parsed
                .get("detail")
                .or_else(|| parsed.get("error"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .unwrap_or(text);
            return Err(format!("({status}) {msg}"));
        }
        return Ok(parsed);
    }

    Err("flow2api local request failed".to_string())
}

pub fn spawn_local_flow_worker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_millis(2500));
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(900))
            .build()
            .unwrap_or_default();

        loop {
            tick.tick().await;
            let Ok(cfg) = load_settings(&app) else {
                continue;
            };
            let base = cfg.bridge_url.trim().trim_end_matches('/').to_string();
            let token = cfg.bridge_token.trim().to_string();
            if base.is_empty() || token.is_empty() {
                continue;
            }

            // Ensure local flow2api is reachable before claiming jobs
            let health_ok = client
                .get(format!("{LOCAL_FLOW_URL}/health"))
                .timeout(Duration::from_secs(3))
                .send()
                .await
                .map(|r| r.status().is_success())
                .unwrap_or(false);
            if !health_ok {
                continue;
            }

            let resp = match client
                .post(format!("{base}/commands/claim-flow-job"))
                .bearer_auth(&token)
                .timeout(Duration::from_secs(15))
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => r,
                _ => continue,
            };

            let body: Value = resp.json().await.unwrap_or_default();
            let Some(cmd_val) = body.get("command").filter(|v| !v.is_null()) else {
                continue;
            };
            let Ok(cmd) = serde_json::from_value::<CommandRecord>(cmd_val.clone()) else {
                continue;
            };

            let c = client.clone();
            let b = base.clone();
            let t = token.clone();
            tauri::async_runtime::spawn(async move {
                execute_local_flow_job(&c, &b, &t, cmd).await;
            });
        }
    });
}

async fn report_progress(client: &reqwest::Client, base: &str, token: &str, cmd_id: &str, p: u32) {
    let _ = client
        .post(format!("{base}/commands/{cmd_id}/flow-progress"))
        .bearer_auth(token)
        .json(&json!({ "progress": p }))
        .send()
        .await;
}

async fn report_finish(
    client: &reqwest::Client,
    base: &str,
    token: &str,
    cmd_id: &str,
    stage: &str,
    ok: bool,
    summary: Option<String>,
    error: Option<String>,
    gen_ms: Option<u64>,
) {
    let _ = client
        .post(format!("{base}/commands/{cmd_id}/flow-finish"))
        .bearer_auth(token)
        .json(&json!({
            "stage": stage,
            "ok": ok,
            "summary": summary,
            "error": error,
            "gen_ms": gen_ms,
        }))
        .send()
        .await;
}

async fn upload_generated_file(
    client: &reqwest::Client,
    base: &str,
    token: &str,
    cmd_id: &str,
    filename: &str,
    content_type: &str,
    stage: FileStage,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let up_req = UploadUrlRequest {
        filename: filename.to_string(),
        content_type: content_type.to_string(),
        size: bytes.len() as u64,
        direction: FileDirection::Output,
        stage: Some(stage),
    };
    let resp = client
        .post(format!("{base}/commands/{cmd_id}/upload-url"))
        .bearer_auth(token)
        .json(&up_req)
        .send()
        .await
        .map_err(|e| format!("Tạo upload-url thất bại: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("upload-url trả HTTP {}", resp.status()));
    }
    let up_data: UploadUrlResponse = resp
        .json()
        .await
        .map_err(|e| format!("Parse upload-url lỗi: {e}"))?;

    let put_resp = client
        .put(&up_data.upload_url)
        .header("Content-Type", content_type)
        .body(bytes)
        .send()
        .await
        .map_err(|e| format!("Upload kết quả Flow lên Bridge thất bại: {e}"))?;
    if !put_resp.status().is_success() {
        return Err(format!("Upload kết quả trả HTTP {}", put_resp.status()));
    }
    Ok(())
}

async fn execute_local_flow_job(
    client: &reqwest::Client,
    base: &str,
    token: &str,
    cmd: CommandRecord,
) {
    let is_video = cmd.status == CommandStatus::GeneratingVideo;
    let stage_name = if is_video { "video" } else { "image" };

    // Collect reference image files from Bridge
    let by_id: HashMap<&str, _> = cmd.files.iter().map(|f| (f.file_id.as_str(), f)).collect();
    let selected_files: Vec<_> = if is_video {
        if !cmd.selected_video_refs.is_empty() {
            cmd.selected_video_refs
                .iter()
                .filter_map(|fid| by_id.get(fid.as_str()).copied())
                .collect()
        } else {
            cmd.files
                .iter()
                .filter(|f| f.stage == FileStage::Input)
                .collect()
        }
    } else {
        cmd.files
            .iter()
            .filter(|f| f.stage == FileStage::Input)
            .collect()
    };

    let mut ref_images: Vec<String> = Vec::new();
    for f in selected_files {
        if !f.content_type.to_ascii_lowercase().starts_with("image/") {
            continue;
        }
        match client.get(&f.download_url).send().await {
            Ok(r) if r.status().is_success() => {
                if let Ok(bytes) = r.bytes().await {
                    let mime = f
                        .content_type
                        .split(';')
                        .next()
                        .unwrap_or("image/png")
                        .trim();
                    ref_images.push(format!("data:{mime};base64,{}", STANDARD.encode(&bytes)));
                }
            }
            _ => {}
        }
    }

    if !is_video {
        let prompt = cmd
            .image_prompt
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(cmd.text.as_str());
        let model = resolve_image_model(cmd.aspect_ratio.as_deref());
        let count = cmd.image_count.clamp(1, 4);
        let round = cmd.image_round.max(1);
        let mut created = 0u32;
        let mut total_ms = 0u64;
        let mut errors: Vec<String> = Vec::new();

        for idx in 1..=count {
            let p = (((idx - 1) * 85) / count).max(15);
            report_progress(client, base, token, &cmd.id, p).await;
            match generate_local_flow_media(client, &model, prompt, &ref_images, false).await {
                Ok((bytes, ct, ext, gen_ms)) => {
                    total_ms += gen_ms;
                    let out_name = format!("stage1_r{round}_{idx}.{ext}");
                    match upload_generated_file(
                        client,
                        base,
                        token,
                        &cmd.id,
                        &out_name,
                        &ct,
                        FileStage::Stage1Image,
                        bytes,
                    )
                    .await
                    {
                        Ok(()) => created += 1,
                        Err(e) => errors.push(format!("Ảnh #{idx}: {e}")),
                    }
                }
                Err(e) => errors.push(format!("Ảnh #{idx}: {e}")),
            }
        }

        if created == 0 {
            report_finish(
                client,
                base,
                token,
                &cmd.id,
                "image",
                false,
                None,
                Some(errors.join(" | ")),
                Some(total_ms),
            )
            .await;
        } else {
            let summary = if errors.is_empty() {
                format!("Đã tạo xong {created} ảnh bằng Flow Local (Lượt {round}).")
            } else {
                format!(
                    "Đã tạo {created}/{count} ảnh bằng Flow Local. Lưu ý: {}",
                    errors.join(" | ")
                )
            };
            report_finish(
                client,
                base,
                token,
                &cmd.id,
                "image",
                true,
                Some(summary),
                None,
                Some(total_ms),
            )
            .await;
        }
    } else {
        let prompt = cmd
            .video_prompt
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(cmd.text.as_str());
        let model = resolve_video_model(cmd.aspect_ratio.as_deref(), cmd.video_duration);
        let capped = if ref_images.len() > 3 {
            &ref_images[..3]
        } else {
            &ref_images[..]
        };

        report_progress(client, base, token, &cmd.id, 20).await;
        match generate_local_flow_media(client, &model, prompt, capped, true).await {
            Ok((bytes, ct, ext, gen_ms)) => {
                let out_name = format!("video_{}.{ext}", &cmd.id[..cmd.id.len().min(8)]);
                match upload_generated_file(
                    client,
                    base,
                    token,
                    &cmd.id,
                    &out_name,
                    &ct,
                    FileStage::OutputVideo,
                    bytes,
                )
                .await
                {
                    Ok(()) => {
                        report_finish(
                            client,
                            base,
                            token,
                            &cmd.id,
                            stage_name,
                            true,
                            Some(format!("Đã tạo xong video bằng Flow Local ({model}).")),
                            None,
                            Some(gen_ms),
                        )
                        .await;
                    }
                    Err(e) => {
                        report_finish(
                            client,
                            base,
                            token,
                            &cmd.id,
                            stage_name,
                            false,
                            None,
                            Some(e),
                            Some(gen_ms),
                        )
                        .await;
                    }
                }
            }
            Err(e) => {
                report_finish(
                    client,
                    base,
                    token,
                    &cmd.id,
                    stage_name,
                    false,
                    None,
                    Some(e),
                    None,
                )
                .await;
            }
        }
    }
}

fn resolve_image_model(aspect_ratio: Option<&str>) -> String {
    let ar = aspect_ratio.unwrap_or("").trim().to_ascii_lowercase();
    if ar.contains("9:16") || ar.contains("portrait") {
        "gemini-3.1-flash-image-portrait".to_string()
    } else if ar.contains("1:1") || ar.contains("square") {
        "gemini-3.1-flash-image-square".to_string()
    } else if ar.contains("4:3") {
        "gemini-3.1-flash-image-four-three".to_string()
    } else if ar.contains("3:4") {
        "gemini-3.1-flash-image-three-four".to_string()
    } else {
        "gemini-3.1-flash-image-landscape".to_string()
    }
}

fn resolve_video_model(aspect_ratio: Option<&str>, duration: Option<u32>) -> String {
    let dur = duration.unwrap_or(8).clamp(3, 15);
    let ar = aspect_ratio.unwrap_or("").trim().to_ascii_lowercase();
    let orient = if ar.contains("9:16") || ar.contains("portrait") {
        "portrait"
    } else {
        "landscape"
    };
    format!("omni-1.2-flash-{dur}s-{orient}")
}

async fn generate_local_flow_media(
    client: &reqwest::Client,
    model: &str,
    prompt: &str,
    ref_images: &[String],
    expect_video: bool,
) -> Result<(Vec<u8>, String, String, u64), String> {
    let started = Instant::now();
    let content_val: Value = if ref_images.is_empty() {
        json!(prompt)
    } else {
        let mut parts = vec![json!({ "type": "text", "text": prompt })];
        for img in ref_images {
            parts.push(json!({ "type": "image_url", "image_url": { "url": img } }));
        }
        Value::Array(parts)
    };

    let payload = json!({
        "model": model,
        "messages": [{ "role": "user", "content": content_val }],
        "stream": true
    });

    let mut resp = client
        .post(format!("{LOCAL_FLOW_URL}/v1/chat/completions"))
        .header("Authorization", format!("Bearer {DEFAULT_FLOW_API_KEY}"))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Gọi flow2api local thất bại: {e}"))?;

    if !resp.status().is_success() {
        let code = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("flow2api local từ chối ({code}): {text}"));
    }

    let mut buffer = String::new();
    let mut full_content = String::new();
    let mut last_reasoning = String::new();
    let mut stream_error: Option<String> = None;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Lỗi đọc SSE từ flow2api local: {e}"))?
    {
        buffer.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].trim().to_string();
            buffer.drain(..=pos);
            if !line.starts_with("data:") {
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

    if let Some(err) = stream_error {
        return Err(format!("flow2api local báo lỗi: {err}"));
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
            "Không có nội dung trả về".to_string()
        };
        return Err(format!("flow2api local không trả link media ({model}): {preview}"));
    };

    let trimmed = media_ref.trim();
    if trimmed.starts_with("data:") {
        let Some((meta, b64)) = trimmed.split_once(',') else {
            return Err("data URL không hợp lệ".to_string());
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
            .map_err(|e| format!("Giải mã base64 thất bại: {e}"))?;
        let ext = ext_from_mime(&mime, expect_video);
        return Ok((bytes, mime, ext, started.elapsed().as_millis() as u64));
    }

    let dl_url = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if trimmed.starts_with('/') {
        format!("{LOCAL_FLOW_URL}{trimmed}")
    } else {
        format!("{LOCAL_FLOW_URL}/{trimmed}")
    };

    let dl_resp = client
        .get(&dl_url)
        .send()
        .await
        .map_err(|e| format!("Tải media từ flow2api local thất bại: {e}"))?;
    if !dl_resp.status().is_success() {
        return Err(format!("Tải media lỗi HTTP {}", dl_resp.status()));
    }
    let header_ct = dl_resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or("").trim().to_string())
        .filter(|s| !s.is_empty());
    let bytes = dl_resp
        .bytes()
        .await
        .map_err(|e| format!("Đọc media thất bại: {e}"))?
        .to_vec();
    let ct = detect_mime(&bytes, header_ct.as_deref(), expect_video);
    let ext = ext_from_mime(&ct, expect_video);
    Ok((bytes, ct, ext, started.elapsed().as_millis() as u64))
}

fn extract_image_src(content: &str) -> Option<String> {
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
