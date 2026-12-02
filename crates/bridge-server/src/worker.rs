use crate::db::StoredFileRow;
use crate::flow2api_client::Flow2ApiClient;
use crate::muse2api_client::{CategorizedRefs, Muse2ApiClient};
use crate::AppState;
use muse_shared::{
    CommandRecord, CommandStatus, FileDirection, FileStage, MediaProvider, TaskKind,
};
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use uuid::Uuid;

struct ActiveJobGuard(Arc<AtomicUsize>);
impl Drop for ActiveJobGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

pub fn spawn_muse2api_worker(state: Arc<AppState>) {
    // Recover any tasks that were interrupted in generating_* if server restarted unexpectedly
    match state.db.recover_interrupted_worker_jobs() {
        Ok(n) if n > 0 => {
            tracing::warn!("Recovered {n} interrupted muse2api task(s) back to pending queue");
        }
        Err(e) => tracing::error!("Failed to recover interrupted muse2api tasks: {e}"),
        _ => {}
    }

    let active_jobs = Arc::new(AtomicUsize::new(0));

    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_millis(1200));
        loop {
            tick.tick().await;

            // Respect pause/stop_all control from Desktop app
            if let Ok(bs) = state.db.get_bridge_state(86400 * 30) {
                if !bs.active || bs.stop_poll {
                    continue;
                }
            }

            // Live concurrency limit: changes made in SettingsTab apply immediately without restart
            let sec = state.runtime_secrets();
            let max_conc = sec.worker_concurrency.clamp(1, 16) as usize;
            let cur = active_jobs.load(Ordering::SeqCst);
            if cur >= max_conc {
                continue;
            }

            let flow_url_lower = sec.flow2api_url.trim().to_ascii_lowercase();
            let include_flow = !flow_url_lower.is_empty() && flow_url_lower != "local";

            match state.db.claim_next_muse2api_job(include_flow) {
                Ok(Some((cmd, files))) => {
                    active_jobs.fetch_add(1, Ordering::SeqCst);
                    let guard = ActiveJobGuard(active_jobs.clone());
                    let st = state.clone();
                    tokio::spawn(async move {
                        let _guard = guard;
                        process_job(st, cmd, files).await;
                    });
                }
                Ok(None) => {}
                Err(e) => {
                    tracing::error!("Worker claim error: {e}");
                }
            }
        }
    });
}

async fn process_job(state: Arc<AppState>, cmd: CommandRecord, files: Vec<StoredFileRow>) {
    let sec = state.runtime_secrets();

    match cmd.status {
        CommandStatus::GeneratingImage => match cmd.image_provider {
            MediaProvider::Flow => {
                if sec.flow2api_url.is_empty() {
                    let _ = state.db.fail_worker_stage(
                        &cmd.id,
                        "image",
                        "Chưa cấu hình FLOW2API_URL trên Bridge Server.",
                    );
                    return;
                }
                let client = Flow2ApiClient::new(sec.flow2api_url, sec.flow2api_key);
                run_flow_image_stage(state, client, cmd, files).await;
            }
            MediaProvider::Muse => {
                if sec.muse2api_url.is_empty() {
                    let _ = state.db.fail_worker_stage(
                        &cmd.id,
                        "image",
                        "Chưa cấu hình MUSE2API_URL trên Bridge Server.",
                    );
                    return;
                }
                let client = Muse2ApiClient::new(sec.muse2api_url, sec.muse2api_key);
                run_image_stage(state, client, cmd, files).await;
            }
        },
        CommandStatus::GeneratingVideo => match cmd.video_provider {
            MediaProvider::Flow => {
                if sec.flow2api_url.is_empty() {
                    let _ = state.db.fail_worker_stage(
                        &cmd.id,
                        "video",
                        "Chưa cấu hình FLOW2API_URL trên Bridge Server.",
                    );
                    return;
                }
                let client = Flow2ApiClient::new(sec.flow2api_url, sec.flow2api_key);
                run_flow_video_stage(state, client, cmd, files).await;
            }
            MediaProvider::Muse => {
                if sec.muse2api_url.is_empty() {
                    let _ = state.db.fail_worker_stage(
                        &cmd.id,
                        "video",
                        "Chưa cấu hình MUSE2API_URL trên Bridge Server.",
                    );
                    return;
                }
                let client = Muse2ApiClient::new(sec.muse2api_url, sec.muse2api_key);
                run_video_stage(state, client, cmd, files).await;
            }
        },
        _ => {}
    }
}

async fn run_flow_image_stage(
    state: Arc<AppState>,
    client: Flow2ApiClient,
    cmd: CommandRecord,
    files: Vec<StoredFileRow>,
) {
    let input_files: Vec<&StoredFileRow> = files
        .iter()
        .filter(|f| f.stage == FileStage::Input)
        .collect();

    let mut refs = CategorizedRefs::default();
    for f in input_files {
        match state.storage.read_bytes(f).await {
            Ok(bytes) => refs.push(&f.content_type, &bytes),
            Err(e) => {
                let _ = state.db.fail_worker_stage(
                    &cmd.id,
                    "image",
                    &format!("Không đọc được file tham chiếu '{}': {e}", f.filename),
                );
                return;
            }
        }
    }

    let prompt = cmd
        .image_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(cmd.text.as_str());

    let count = cmd.image_count.clamp(1, 4);
    let round = cmd.image_round.max(1);
    let mut created_count = 0u32;
    let mut errors: Vec<String> = Vec::new();
    let mut total_gen_ms: u64 = 0;

    for idx in 1..=count {
        let base_progress = ((idx - 1) * 90) / count;
        let _ = state
            .db
            .update_worker_progress(&cmd.id, base_progress.max(12), Some("flow2api"));

        match client
            .generate_image(prompt, cmd.aspect_ratio.as_deref(), &refs.images)
            .await
        {
            Ok(media) => {
                total_gen_ms += media.gen_ms;
                let out_name = format!("stage1_r{round}_{idx}.{}", media.ext);
                let file_id = format!("{}-{out_name}", &Uuid::new_v4().simple().to_string()[..12]);
                let key = format!("commands/{}/{file_id}", cmd.id);
                let size = media.bytes.len() as u64;

                match state
                    .storage
                    .store_bytes(&key, &media.content_type, media.bytes)
                    .await
                {
                    Ok(external_url) => {
                        let row = StoredFileRow {
                            file_id,
                            command_id: cmd.id.clone(),
                            filename: out_name,
                            size,
                            content_type: media.content_type,
                            direction: FileDirection::Output,
                            stage: FileStage::Stage1Image,
                            round,
                            storage_key: key,
                            external_url,
                        };
                        if let Err(e) = state.db.add_file(&row) {
                            errors.push(format!("Ảnh #{idx}: lỗi lưu DB: {e}"));
                        } else {
                            created_count += 1;
                        }
                    }
                    Err(e) => errors.push(format!("Ảnh #{idx}: lỗi lưu Storage: {e}")),
                }
            }
            Err(e) => errors.push(format!("Ảnh #{idx}: {e}")),
        }
    }

    if created_count == 0 {
        let msg = if errors.is_empty() {
            "Flow không tạo được ảnh nào ở bước 1.".to_string()
        } else {
            errors.join(" | ")
        };
        let _ = state.db.fail_worker_stage(&cmd.id, "image", &msg);
        return;
    }

    let next_status = match cmd.task_kind {
        TaskKind::ImageToVideo => CommandStatus::AwaitingReview,
        _ => CommandStatus::Done,
    };

    let summary = if errors.is_empty() {
        format!("Đã tạo xong {created_count} ảnh bằng Flow (Lượt {round}).")
    } else {
        format!(
            "Đã tạo {created_count}/{count} ảnh bằng Flow (Lượt {round}). Lưu ý: {}",
            errors.join(" | ")
        )
    };

    let _ = state.db.finish_image_stage(
        &cmd.id,
        next_status,
        &summary,
        Some(0),
        Some(total_gen_ms),
        Some("flow2api"),
    );
}

async fn run_flow_video_stage(
    state: Arc<AppState>,
    client: Flow2ApiClient,
    cmd: CommandRecord,
    files: Vec<StoredFileRow>,
) {
    let by_id: HashMap<&str, &StoredFileRow> =
        files.iter().map(|f| (f.file_id.as_str(), f)).collect();

    let selected_rows: Vec<&StoredFileRow> = if !cmd.selected_video_refs.is_empty() {
        cmd.selected_video_refs
            .iter()
            .filter_map(|fid| by_id.get(fid.as_str()).copied())
            .collect()
    } else {
        files
            .iter()
            .filter(|f| f.stage == FileStage::Input)
            .collect()
    };

    let mut refs = CategorizedRefs::default();
    for f in selected_rows {
        match state.storage.read_bytes(f).await {
            Ok(bytes) => refs.push(&f.content_type, &bytes),
            Err(e) => {
                let _ = state.db.fail_worker_stage(
                    &cmd.id,
                    "video",
                    &format!("Không đọc được file tham chiếu video '{}': {e}", f.filename),
                );
                return;
            }
        }
    }

    let prompt = cmd
        .video_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(cmd.text.as_str());

    let _ = state
        .db
        .update_worker_progress(&cmd.id, 18, Some("flow2api"));

    match client
        .generate_video(
            prompt,
            cmd.aspect_ratio.as_deref(),
            cmd.video_duration,
            &refs.images,
        )
        .await
    {
        Ok(media) => {
            let out_name = format!("video_{}.{}", &cmd.id[..cmd.id.len().min(8)], media.ext);
            let file_id = format!("{}-{out_name}", &Uuid::new_v4().simple().to_string()[..12]);
            let key = format!("commands/{}/{file_id}", cmd.id);
            let size = media.bytes.len() as u64;

            match state
                .storage
                .store_bytes(&key, &media.content_type, media.bytes)
                .await
            {
                Ok(external_url) => {
                    let row = StoredFileRow {
                        file_id,
                        command_id: cmd.id.clone(),
                        filename: out_name,
                        size,
                        content_type: media.content_type,
                        direction: FileDirection::Output,
                        stage: FileStage::OutputVideo,
                        round: cmd.image_round,
                        storage_key: key,
                        external_url,
                    };
                    if let Err(e) = state.db.add_file(&row) {
                        let _ = state.db.fail_worker_stage(
                            &cmd.id,
                            "video",
                            &format!("Lỗi lưu DB video Flow: {e}"),
                        );
                        return;
                    }
                    let _ = state.db.finish_video_stage(
                        &cmd.id,
                        &format!("Đã tạo xong video bằng Flow ({}).", media.model),
                        Some(0),
                        Some(media.gen_ms),
                        Some("flow2api"),
                    );
                }
                Err(e) => {
                    let _ = state.db.fail_worker_stage(
                        &cmd.id,
                        "video",
                        &format!("Lỗi đẩy video Flow lên Storage: {e}"),
                    );
                }
            }
        }
        Err(e) => {
            let _ = state.db.fail_worker_stage(&cmd.id, "video", &e);
        }
    }
}

async fn run_image_stage(
    state: Arc<AppState>,
    client: Muse2ApiClient,
    cmd: CommandRecord,
    files: Vec<StoredFileRow>,
) {
    let input_files: Vec<&StoredFileRow> = files
        .iter()
        .filter(|f| f.stage == FileStage::Input)
        .collect();

    let mut refs = CategorizedRefs::default();
    for f in input_files {
        match state.storage.read_bytes(f).await {
            Ok(bytes) => refs.push(&f.content_type, &bytes),
            Err(e) => {
                let _ = state.db.fail_worker_stage(
                    &cmd.id,
                    "image",
                    &format!("Không đọc được file tham chiếu '{}': {e}", f.filename),
                );
                return;
            }
        }
    }

    let prompt = cmd
        .image_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(cmd.text.as_str());

    let count = cmd.image_count.clamp(1, 4);
    let round = cmd.image_round.max(1);
    let mut created_count = 0u32;
    let mut errors: Vec<String> = Vec::new();
    let mut total_queue_ms: u64 = 0;
    let mut total_gen_ms: u64 = 0;
    let mut last_account: Option<String> = None;

    for idx in 1..=count {
        let base_progress = ((idx - 1) * 90) / count;
        let _ = state
            .db
            .update_worker_progress(&cmd.id, base_progress.max(8), None);

        let idem_key = format!("{}-r{}-i{}", cmd.id, round, idx);
        let upstream_id = match client
            .submit_image_task(
                prompt,
                cmd.aspect_ratio.as_deref(),
                &refs,
                &idem_key,
                cmd.raw_prompt,
            )
            .await
        {
            Ok(tid) => tid,
            Err(e) => {
                errors.push(format!("Ảnh #{idx}: {e}"));
                continue;
            }
        };

        let deadline = Instant::now() + Duration::from_secs(900);
        let mut completed_poll = None;
        let mut last_err = None;
        let mut consecutive_poll_errors = 0u32;

        while Instant::now() < deadline {
            tokio::time::sleep(Duration::from_secs(3)).await;
            match client.poll_image_task(&upstream_id).await {
                Ok(poll) => {
                    consecutive_poll_errors = 0;
                    if let Some(ref acc) = poll.account {
                        last_account = Some(acc.clone());
                    }
                    let slice = 90 / count;
                    let step_p = base_progress + (poll.progress * slice) / 100;
                    let _ = state.db.update_worker_progress(
                        &cmd.id,
                        step_p.clamp(10, 95),
                        last_account.as_deref(),
                    );
                    if poll.status == "completed" {
                        completed_poll = Some(poll);
                        break;
                    }
                    if poll.status == "failed" {
                        last_err = Some(
                            poll.error
                                .unwrap_or_else(|| "muse2api báo tạo ảnh thất bại".to_string()),
                        );
                        break;
                    }
                }
                Err(e) => {
                    consecutive_poll_errors += 1;
                    tracing::warn!(
                        "Image poll transient error ({consecutive_poll_errors}) for {}: {e}",
                        cmd.id
                    );
                    if e.contains("404") || consecutive_poll_errors >= 10 {
                        last_err = Some(format!(
                            "Mất kết nối hoặc không tìm thấy task trên muse2api (có thể dịch vụ đã khởi động lại): {e}"
                        ));
                        break;
                    }
                }
            }
        }

        let Some(poll) = completed_poll else {
            errors.push(format!(
                "Ảnh #{idx}: {}",
                last_err.unwrap_or_else(|| "Quá thời gian chờ tạo ảnh".to_string())
            ));
            continue;
        };

        total_queue_ms += poll.queue_ms.unwrap_or(0);
        total_gen_ms += poll.gen_ms.unwrap_or(0);

        let Some(filename) = poll.filename else {
            errors.push(format!("Ảnh #{idx}: muse2api không trả tên file ảnh"));
            continue;
        };

        match client.download_media(&filename).await {
            Ok((bytes, content_type)) => {
                let ext = filename.rsplit('.').next().unwrap_or("webp");
                let out_name = format!("stage1_r{round}_{idx}.{ext}");
                let file_id = format!("{}-{out_name}", &Uuid::new_v4().simple().to_string()[..12]);
                let key = format!("commands/{}/{file_id}", cmd.id);
                let size = bytes.len() as u64;

                match state.storage.store_bytes(&key, &content_type, bytes).await {
                    Ok(external_url) => {
                        let row = StoredFileRow {
                            file_id,
                            command_id: cmd.id.clone(),
                            filename: out_name,
                            size,
                            content_type,
                            direction: FileDirection::Output,
                            stage: FileStage::Stage1Image,
                            round,
                            storage_key: key,
                            external_url,
                        };
                        if let Err(e) = state.db.add_file(&row) {
                            errors.push(format!("Ảnh #{idx}: lỗi lưu DB: {e}"));
                        } else {
                            created_count += 1;
                        }
                    }
                    Err(e) => {
                        errors.push(format!("Ảnh #{idx}: lỗi lưu Storage: {e}"));
                    }
                }
            }
            Err(e) => {
                errors.push(format!("Ảnh #{idx}: {e}"));
            }
        }
    }

    if created_count == 0 {
        let msg = if errors.is_empty() {
            "Không tạo được ảnh nào ở bước 1.".to_string()
        } else {
            errors.join(" | ")
        };
        let _ = state.db.fail_worker_stage(&cmd.id, "image", &msg);
        return;
    }

    let next_status = match cmd.task_kind {
        TaskKind::ImageToVideo => CommandStatus::AwaitingReview,
        _ => CommandStatus::Done,
    };

    let summary = if errors.is_empty() {
        format!("Đã tạo xong {created_count} ảnh (Lượt {round}).")
    } else {
        format!(
            "Đã tạo {created_count}/{count} ảnh (Lượt {round}). Lưu ý: {}",
            errors.join(" | ")
        )
    };

    let _ = state.db.finish_image_stage(
        &cmd.id,
        next_status,
        &summary,
        Some(total_queue_ms),
        Some(total_gen_ms),
        last_account.as_deref(),
    );
}

async fn run_video_stage(
    state: Arc<AppState>,
    client: Muse2ApiClient,
    cmd: CommandRecord,
    files: Vec<StoredFileRow>,
) {
    let by_id: HashMap<&str, &StoredFileRow> =
        files.iter().map(|f| (f.file_id.as_str(), f)).collect();

    // Strict Task Data Isolation:
    // - If user selected refs for step 2, use ONLY those exact file_ids belonging to this command in exact order.
    // - Otherwise (VideoOnly mode), use this command's Input files.
    let selected_rows: Vec<&StoredFileRow> = if !cmd.selected_video_refs.is_empty() {
        cmd.selected_video_refs
            .iter()
            .filter_map(|fid| by_id.get(fid.as_str()).copied())
            .collect()
    } else {
        files
            .iter()
            .filter(|f| f.stage == FileStage::Input)
            .collect()
    };

    let mut refs = CategorizedRefs::default();
    for f in selected_rows {
        match state.storage.read_bytes(f).await {
            Ok(bytes) => refs.push(&f.content_type, &bytes),
            Err(e) => {
                let _ = state.db.fail_worker_stage(
                    &cmd.id,
                    "video",
                    &format!("Không đọc được file tham chiếu video '{}': {e}", f.filename),
                );
                return;
            }
        }
    }

    let prompt = cmd
        .video_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(cmd.text.as_str());

    let _ = state.db.update_worker_progress(&cmd.id, 10, None);

    let upstream_id = match client
        .submit_video_task(
            prompt,
            cmd.video_duration,
            cmd.aspect_ratio.as_deref(),
            &refs,
            cmd.raw_prompt,
        )
        .await
    {
        Ok(tid) => tid,
        Err(e) => {
            let _ = state.db.fail_worker_stage(&cmd.id, "video", &e);
            return;
        }
    };

    let deadline = Instant::now() + Duration::from_secs(1800);
    let mut completed_poll = None;
    let mut last_err = None;
    let mut last_account: Option<String> = None;
    let mut consecutive_poll_errors: u32 = 0;

    while Instant::now() < deadline {
        tokio::time::sleep(Duration::from_secs(4)).await;
        match client.poll_video_task(&upstream_id).await {
            Ok(poll) => {
                consecutive_poll_errors = 0;
                if let Some(ref acc) = poll.account {
                    last_account = Some(acc.clone());
                }
                let _ = state.db.update_worker_progress(
                    &cmd.id,
                    poll.progress.clamp(12, 96),
                    last_account.as_deref(),
                );
                if poll.status == "completed" {
                    completed_poll = Some(poll);
                    break;
                }
                if poll.status == "failed" {
                    last_err = Some(
                        poll.error
                            .unwrap_or_else(|| "muse2api báo tạo video thất bại".to_string()),
                    );
                    break;
                }
            }
            Err(e) => {
                consecutive_poll_errors += 1;
                tracing::warn!("Video poll error ({consecutive_poll_errors}) for {}: {e}", cmd.id);
                if e.contains("404") || consecutive_poll_errors >= 10 {
                    last_err = Some(format!(
                        "Mất kết nối hoặc task không còn trên muse2api ({e})"
                    ));
                    break;
                }
            }
        }
    }

    let Some(poll) = completed_poll else {
        let _ = state.db.fail_worker_stage(
            &cmd.id,
            "video",
            &last_err.unwrap_or_else(|| "Quá thời gian chờ tạo video".to_string()),
        );
        return;
    };

    let Some(filename) = poll.filename else {
        let _ = state
            .db
            .fail_worker_stage(&cmd.id, "video", "muse2api không trả tên file video");
        return;
    };

    match client.download_media(&filename).await {
        Ok((bytes, content_type)) => {
            let ext = filename.rsplit('.').next().unwrap_or("mp4");
            let out_name = format!("video_{}.{ext}", &cmd.id[..cmd.id.len().min(8)]);
            let file_id = format!("{}-{out_name}", &Uuid::new_v4().simple().to_string()[..12]);
            let key = format!("commands/{}/{file_id}", cmd.id);
            let size = bytes.len() as u64;

            match state.storage.store_bytes(&key, &content_type, bytes).await {
                Ok(external_url) => {
                    let row = StoredFileRow {
                        file_id,
                        command_id: cmd.id.clone(),
                        filename: out_name,
                        size,
                        content_type,
                        direction: FileDirection::Output,
                        stage: FileStage::OutputVideo,
                        round: cmd.image_round,
                        storage_key: key,
                        external_url,
                    };
                    if let Err(e) = state.db.add_file(&row) {
                        let _ = state
                            .db
                            .fail_worker_stage(&cmd.id, "video", &format!("Lỗi lưu DB video: {e}"));
                        return;
                    }
                    let _ = state.db.finish_video_stage(
                        &cmd.id,
                        "Đã tạo xong video thành công.",
                        poll.queue_ms,
                        poll.gen_ms,
                        last_account.as_deref(),
                    );
                }
                Err(e) => {
                    let _ = state.db.fail_worker_stage(
                        &cmd.id,
                        "video",
                        &format!("Lỗi đẩy video lên Storage: {e}"),
                    );
                }
            }
        }
        Err(e) => {
            let _ = state.db.fail_worker_stage(&cmd.id, "video", &e);
        }
    }
}
