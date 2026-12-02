use chrono::{DateTime, Duration, Utc};
use muse_shared::{
    ApproveVideoRequest, BridgeControlState, CommandFile, CommandRecord, CommandStatus,
    ExecutionMode, FileDirection, FileStage, MediaProvider, RegenerateImagesRequest,
    RuntimeBridgeSettings, TaskKind, UpdateRuntimeBridgeSettings,
};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashSet;
use std::path::Path;
use std::sync::{Arc, Mutex};

const COMMAND_SELECT_COLS: &str = "id, text, source, batch_id, allowed_accounts, claimed_by, status, result, created_at, updated_at, claimed_at, execution_mode, task_kind, image_prompt, video_prompt, image_count, aspect_ratio, video_duration, selected_video_refs, progress, image_round, queue_ms, gen_ms, error_detail, failed_stage, image_provider, video_provider, raw_prompt";

#[derive(Debug, Clone)]
pub struct StoredFileRow {
    pub file_id: String,
    pub command_id: String,
    pub filename: String,
    pub size: u64,
    pub content_type: String,
    pub direction: FileDirection,
    pub stage: FileStage,
    pub round: u32,
    pub storage_key: String,
    pub external_url: Option<String>,
}

#[derive(Debug, Clone)]
pub struct NewCommandParams<'a> {
    pub id: &'a str,
    pub text: &'a str,
    pub source: &'a str,
    pub batch_id: Option<&'a str>,
    pub allowed_accounts: &'a [String],
    pub execution_mode: ExecutionMode,
    pub task_kind: TaskKind,
    pub image_provider: MediaProvider,
    pub video_provider: MediaProvider,
    pub raw_prompt: bool,
    pub image_prompt: Option<&'a str>,
    pub video_prompt: Option<&'a str>,
    pub image_count: u32,
    pub aspect_ratio: Option<&'a str>,
    pub video_duration: Option<u32>,
    pub defer_start: bool,
}

#[derive(Debug, Clone)]
pub struct RuntimeSecrets {
    pub execution_mode: ExecutionMode,
    pub muse2api_url: String,
    pub muse2api_key: String,
    pub flow2api_url: String,
    pub flow2api_key: String,
    pub flow2api_admin_user: String,
    pub flow2api_admin_pass: String,
    pub worker_concurrency: u32,
}

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

impl Database {
    pub fn open(path: &str) -> Result<Self, String> {
        if let Some(parent) = Path::new(path).parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create DB directory: {e}"))?;
            }
        }
        let conn = Connection::open(path).map_err(|e| format!("Failed to open SQLite: {e}"))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS commands (
                id TEXT PRIMARY KEY,
                text TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'my-tool',
                batch_id TEXT,
                allowed_accounts TEXT NOT NULL DEFAULT '[]',
                claimed_by TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                result TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                claimed_at TEXT,
                execution_mode TEXT NOT NULL DEFAULT 'agent_poll',
                task_kind TEXT NOT NULL DEFAULT 'legacy_poll',
                image_prompt TEXT,
                video_prompt TEXT,
                image_count INTEGER NOT NULL DEFAULT 1,
                aspect_ratio TEXT,
                video_duration INTEGER,
                selected_video_refs TEXT NOT NULL DEFAULT '[]',
                progress INTEGER NOT NULL DEFAULT 0,
                image_round INTEGER NOT NULL DEFAULT 0,
                queue_ms INTEGER,
                gen_ms INTEGER,
                error_detail TEXT,
                failed_stage TEXT,
                image_provider TEXT NOT NULL DEFAULT 'muse',
                video_provider TEXT NOT NULL DEFAULT 'muse',
                raw_prompt INTEGER NOT NULL DEFAULT 0
            );

            CREATE INDEX IF NOT EXISTS idx_commands_status_created
                ON commands(status, created_at);

            CREATE TABLE IF NOT EXISTS command_files (
                file_id TEXT PRIMARY KEY,
                command_id TEXT NOT NULL,
                filename TEXT NOT NULL,
                size INTEGER NOT NULL,
                content_type TEXT NOT NULL,
                direction TEXT NOT NULL,
                stage TEXT NOT NULL DEFAULT 'input',
                round INTEGER NOT NULL DEFAULT 0,
                storage_key TEXT NOT NULL,
                external_url TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (command_id) REFERENCES commands(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_command_files_command_id
                ON command_files(command_id);

            CREATE TABLE IF NOT EXISTS bridge_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                active INTEGER NOT NULL DEFAULT 1,
                stop_poll INTEGER NOT NULL DEFAULT 0,
                last_heartbeat_at TEXT,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS runtime_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                execution_mode TEXT,
                muse2api_url TEXT,
                muse2api_key TEXT,
                flow2api_url TEXT,
                flow2api_key TEXT,
                flow2api_admin_user TEXT,
                flow2api_admin_pass TEXT,
                worker_concurrency INTEGER,
                updated_at TEXT NOT NULL
            );
            ",
        )
        .map_err(|e| format!("Failed to migrate SQLite: {e}"))?;

        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let _ = conn.execute(
            "INSERT OR IGNORE INTO bridge_state (id, active, stop_poll, last_heartbeat_at, updated_at)
             VALUES (1, 1, 0, NULL, ?1)",
            params![now],
        );

        // Safe non-destructive migrations for existing bridge.db volumes
        let alter_statements = [
            "ALTER TABLE commands ADD COLUMN allowed_accounts TEXT NOT NULL DEFAULT '[]'",
            "ALTER TABLE commands ADD COLUMN claimed_by TEXT",
            "ALTER TABLE commands ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'agent_poll'",
            "ALTER TABLE commands ADD COLUMN task_kind TEXT NOT NULL DEFAULT 'legacy_poll'",
            "ALTER TABLE commands ADD COLUMN image_prompt TEXT",
            "ALTER TABLE commands ADD COLUMN video_prompt TEXT",
            "ALTER TABLE commands ADD COLUMN image_count INTEGER NOT NULL DEFAULT 1",
            "ALTER TABLE commands ADD COLUMN aspect_ratio TEXT",
            "ALTER TABLE commands ADD COLUMN video_duration INTEGER",
            "ALTER TABLE commands ADD COLUMN selected_video_refs TEXT NOT NULL DEFAULT '[]'",
            "ALTER TABLE commands ADD COLUMN progress INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE commands ADD COLUMN image_round INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE commands ADD COLUMN queue_ms INTEGER",
            "ALTER TABLE commands ADD COLUMN gen_ms INTEGER",
            "ALTER TABLE commands ADD COLUMN error_detail TEXT",
            "ALTER TABLE commands ADD COLUMN failed_stage TEXT",
            "ALTER TABLE commands ADD COLUMN image_provider TEXT NOT NULL DEFAULT 'muse'",
            "ALTER TABLE commands ADD COLUMN video_provider TEXT NOT NULL DEFAULT 'muse'",
            "ALTER TABLE commands ADD COLUMN raw_prompt INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE command_files ADD COLUMN stage TEXT NOT NULL DEFAULT 'input'",
            "ALTER TABLE command_files ADD COLUMN round INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE runtime_settings ADD COLUMN flow2api_url TEXT",
            "ALTER TABLE runtime_settings ADD COLUMN flow2api_key TEXT",
            "ALTER TABLE runtime_settings ADD COLUMN flow2api_admin_user TEXT",
            "ALTER TABLE runtime_settings ADD COLUMN flow2api_admin_pass TEXT",
        ];
        for sql in alter_statements {
            let _ = conn.execute(sql, []);
        }

        // Backfill stage for legacy output rows if still marked 'input'
        let _ = conn.execute(
            "UPDATE command_files SET stage = 'output' WHERE direction = 'output' AND stage = 'input'",
            [],
        );

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn initial_runnable_status(execution_mode: ExecutionMode, task_kind: TaskKind) -> CommandStatus {
        match execution_mode {
            ExecutionMode::AgentPoll => CommandStatus::Pending,
            ExecutionMode::Muse2Api => match task_kind {
                TaskKind::ImageToVideo | TaskKind::ImageOnly => CommandStatus::PendingImage,
                TaskKind::VideoOnly => CommandStatus::PendingVideo,
                TaskKind::LegacyPoll => CommandStatus::Pending,
            },
        }
    }

    pub fn create_command(&self, p: NewCommandParams<'_>) -> Result<CommandRecord, String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let allowed_json =
            serde_json::to_string(p.allowed_accounts).unwrap_or_else(|_| "[]".to_string());
        let status = if p.defer_start {
            CommandStatus::Draft
        } else {
            Self::initial_runnable_status(p.execution_mode, p.task_kind)
        };
        let image_count = p.image_count.clamp(1, 4);
        let image_round = if matches!(p.task_kind, TaskKind::ImageToVideo | TaskKind::ImageOnly)
            && p.execution_mode == ExecutionMode::Muse2Api
        {
            1
        } else {
            0
        };

        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO commands (
                id, text, source, batch_id, allowed_accounts, claimed_by, status, result,
                created_at, updated_at, claimed_at, execution_mode, task_kind,
                image_prompt, video_prompt, image_count, aspect_ratio, video_duration,
                selected_video_refs, progress, image_round, queue_ms, gen_ms, error_detail, failed_stage,
                image_provider, video_provider, raw_prompt
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, NULL, ?6, NULL,
                ?7, ?7, NULL, ?8, ?9,
                ?10, ?11, ?12, ?13, ?14,
                '[]', 0, ?15, NULL, NULL, NULL, NULL,
                ?16, ?17, ?18
             )",
            params![
                p.id,
                p.text,
                p.source,
                p.batch_id,
                allowed_json,
                status.as_str(),
                now,
                p.execution_mode.as_str(),
                p.task_kind.as_str(),
                p.image_prompt,
                p.video_prompt,
                image_count as i64,
                p.aspect_ratio,
                p.video_duration.filter(|&v| v > 0).map(|v| v as i64),
                image_round as i64,
                p.image_provider.as_str(),
                p.video_provider.as_str(),
                if p.raw_prompt { 1i64 } else { 0i64 },
            ],
        )
        .map_err(|e| format!("DB insert command failed: {e}"))?;

        Ok(CommandRecord {
            id: p.id.to_string(),
            text: p.text.to_string(),
            source: p.source.to_string(),
            batch_id: p.batch_id.map(str::to_string),
            allowed_accounts: p.allowed_accounts.to_vec(),
            claimed_by: None,
            status,
            result: None,
            files: vec![],
            created_at: now.clone(),
            updated_at: now,
            claimed_at: None,
            execution_mode: p.execution_mode,
            task_kind: p.task_kind,
            image_provider: p.image_provider,
            video_provider: p.video_provider,
            raw_prompt: p.raw_prompt,
            image_prompt: p.image_prompt.map(str::to_string),
            video_prompt: p.video_prompt.map(str::to_string),
            image_count,
            aspect_ratio: p.aspect_ratio.map(str::to_string),
            video_duration: p.video_duration,
            selected_video_refs: vec![],
            progress: 0,
            image_round,
            queue_ms: None,
            gen_ms: None,
            error_detail: None,
            failed_stage: None,
        })
    }

    pub fn start_draft_command(&self, id: &str) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let row: Option<(String, String, String)> = conn
            .query_row(
                "SELECT status, execution_mode, task_kind FROM commands WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let Some((status, mode_s, kind_s)) = row else {
            return Ok(None);
        };

        if status == "draft" {
            let mode = ExecutionMode::from_str(&mode_s).unwrap_or(ExecutionMode::Muse2Api);
            let kind = TaskKind::from_str(&kind_s).unwrap_or(TaskKind::ImageToVideo);
            let next = Self::initial_runnable_status(mode, kind);
            conn.execute(
                "UPDATE commands SET status = ?1, updated_at = ?2 WHERE id = ?3 AND status = 'draft'",
                params![next.as_str(), now, id],
            )
            .map_err(|e| e.to_string())?;
        }
        drop(conn);
        self.get_command(id)
    }

    pub fn get_command(&self, id: &str) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let sql = format!("SELECT {COMMAND_SELECT_COLS} FROM commands WHERE id = ?1");
        let row = conn
            .query_row(&sql, params![id], row_to_command)
            .optional()
            .map_err(|e| format!("DB get_command failed: {e}"))?;

        match row {
            None => Ok(None),
            Some(cmd) => {
                let files = load_files_for_command(&conn, &cmd.id)?;
                Ok(Some((cmd, files)))
            }
        }
    }

    pub fn list_commands(
        &self,
        status_filter: Option<CommandStatus>,
        account_filter: Option<&str>,
        limit: Option<usize>,
    ) -> Result<Vec<(CommandRecord, Vec<StoredFileRow>)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut results = Vec::new();

        // BE-REQUIREMENTS 4.3: status=pending must be FIFO (oldest first) and exclude draft/muse2api jobs
        let (sql, is_filtered) = match status_filter {
            Some(CommandStatus::Pending) => (
                format!(
                    "SELECT {COMMAND_SELECT_COLS} FROM commands
                     WHERE status = ?1 ORDER BY created_at ASC, rowid ASC LIMIT 100"
                ),
                true,
            ),
            Some(_) => (
                format!(
                    "SELECT {COMMAND_SELECT_COLS} FROM commands
                     WHERE status = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 200"
                ),
                true,
            ),
            None => (
                format!(
                    "SELECT {COMMAND_SELECT_COLS} FROM commands
                     WHERE status != 'draft' ORDER BY created_at DESC, rowid DESC LIMIT 200"
                ),
                false,
            ),
        };

        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let cmds: Vec<CommandRecord> = if is_filtered {
            let s = status_filter.unwrap().as_str();
            stmt.query_map(params![s], row_to_command)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        } else {
            stmt.query_map([], row_to_command)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };

        let max_items = match status_filter {
            Some(CommandStatus::Pending) => {
                let default_lim = if account_filter.is_some() { 5 } else { 20 };
                limit.unwrap_or(default_lim).clamp(1, 20)
            }
            _ => limit.unwrap_or(200).clamp(1, 200),
        };

        for cmd in cmds {
            if let Some(acc) = account_filter {
                if !cmd.allowed_accounts.is_empty() && !cmd.allowed_accounts.iter().any(|a| a == acc) {
                    continue;
                }
            }
            let files = load_files_for_command(&conn, &cmd.id)?;
            results.push((cmd, files));
            if results.len() >= max_items {
                break;
            }
        }

        Ok(results)
    }

    /// Atomic claim for legacy Agent Poll (`status = 'pending'`).
    pub fn claim_command(
        &self,
        id: &str,
        claimed_by: Option<&str>,
    ) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, ClaimError> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| ClaimError::Internal(e.to_string()))?;

        let existing: Option<(String, String)> = conn
            .query_row(
                "SELECT status, allowed_accounts FROM commands WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| ClaimError::Internal(e.to_string()))?;

        let Some((status, allowed_json)) = existing else {
            return Ok(None);
        };

        if status != "pending" {
            return Err(ClaimError::AlreadyClaimed);
        }

        if let Some(acc) = claimed_by {
            let allowed: Vec<String> = serde_json::from_str(&allowed_json).unwrap_or_default();
            if !allowed.is_empty() && !allowed.iter().any(|a| a == acc) {
                return Err(ClaimError::NotAllowedForAccount);
            }
        }

        let affected = conn
            .execute(
                "UPDATE commands SET status = 'processing', claimed_by = ?1, claimed_at = ?2, updated_at = ?2
                 WHERE id = ?3 AND status = 'pending'",
                params![claimed_by, now, id],
            )
            .map_err(|e| ClaimError::Internal(e.to_string()))?;

        if affected == 0 {
            return Err(ClaimError::AlreadyClaimed);
        }

        drop(conn);
        self.get_command(id).map_err(ClaimError::Internal)
    }

    /// Atomically claims the oldest queued muse2api job (`pending_image` or `pending_video`).
    /// When `include_flow` is false, Flow-provider stages are skipped so the Desktop Local Flow Worker can claim them.
    pub fn claim_next_muse2api_job(
        &self,
        include_flow: bool,
    ) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;

        let sql = if include_flow {
            "SELECT id, status FROM commands
             WHERE execution_mode = 'muse2api' AND status IN ('pending_image', 'pending_video')
             ORDER BY updated_at ASC, rowid ASC LIMIT 1"
        } else {
            "SELECT id, status FROM commands
             WHERE execution_mode = 'muse2api'
               AND (
                 (status = 'pending_image' AND image_provider != 'flow')
                 OR (status = 'pending_video' AND video_provider != 'flow')
               )
             ORDER BY updated_at ASC, rowid ASC LIMIT 1"
        };

        let candidate: Option<(String, String)> = conn
            .query_row(sql, [], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .map_err(|e| e.to_string())?;

        let Some((id, status)) = candidate else {
            return Ok(None);
        };

        let next_status = if status == "pending_image" {
            "generating_image"
        } else {
            "generating_video"
        };

        let affected = conn
            .execute(
                "UPDATE commands
                 SET status = ?1, claimed_at = ?2, updated_at = ?2, progress = 5, error_detail = NULL
                 WHERE id = ?3 AND status = ?4",
                params![next_status, now, id, status],
            )
            .map_err(|e| e.to_string())?;

        if affected == 0 {
            return Ok(None);
        }

        drop(conn);
        self.get_command(&id)
    }

    /// Atomically claims the oldest queued Flow job (`pending_image` with `image_provider='flow'`
    /// or `pending_video` with `video_provider='flow'`) for the Desktop Local Flow Worker.
    pub fn claim_next_local_flow_job(
        &self,
    ) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;

        let candidate: Option<(String, String)> = conn
            .query_row(
                "SELECT id, status FROM commands
                 WHERE execution_mode = 'muse2api'
                   AND (
                     (status = 'pending_image' AND image_provider = 'flow')
                     OR (status = 'pending_video' AND video_provider = 'flow')
                   )
                 ORDER BY updated_at ASC, rowid ASC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let Some((id, status)) = candidate else {
            return Ok(None);
        };

        let next_status = if status == "pending_image" {
            "generating_image"
        } else {
            "generating_video"
        };

        let affected = conn
            .execute(
                "UPDATE commands
                 SET status = ?1, claimed_by = 'flow2api-local', claimed_at = ?2, updated_at = ?2, progress = 8, error_detail = NULL
                 WHERE id = ?3 AND status = ?4",
                params![next_status, now, id, status],
            )
            .map_err(|e| e.to_string())?;

        if affected == 0 {
            return Ok(None);
        }

        drop(conn);
        self.get_command(&id)
    }

    pub fn update_worker_progress(
        &self,
        id: &str,
        progress: u32,
        claimed_by: Option<&str>,
    ) -> Result<(), String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if let Some(acc) = claimed_by {
            conn.execute(
                "UPDATE commands SET progress = ?1, claimed_by = ?2, updated_at = ?3 WHERE id = ?4",
                params![progress.min(100) as i64, acc, now, id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE commands SET progress = ?1, updated_at = ?2 WHERE id = ?3",
                params![progress.min(100) as i64, now, id],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn finish_image_stage(
        &self,
        id: &str,
        next_status: CommandStatus,
        result_text: &str,
        queue_ms: Option<u64>,
        gen_ms: Option<u64>,
        claimed_by: Option<&str>,
    ) -> Result<(), String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE commands
             SET status = ?1, result = ?2, progress = 100, queue_ms = ?3, gen_ms = ?4,
                 claimed_by = COALESCE(?5, claimed_by), error_detail = NULL, failed_stage = NULL, updated_at = ?6
             WHERE id = ?7",
            params![
                next_status.as_str(),
                result_text,
                queue_ms.map(|v| v as i64),
                gen_ms.map(|v| v as i64),
                claimed_by,
                now,
                id
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn finish_video_stage(
        &self,
        id: &str,
        result_text: &str,
        queue_ms: Option<u64>,
        gen_ms: Option<u64>,
        claimed_by: Option<&str>,
    ) -> Result<(), String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE commands
             SET status = 'done', result = ?1, progress = 100, queue_ms = ?2, gen_ms = ?3,
                 claimed_by = COALESCE(?4, claimed_by), error_detail = NULL, failed_stage = NULL, updated_at = ?5
             WHERE id = ?6",
            params![
                result_text,
                queue_ms.map(|v| v as i64),
                gen_ms.map(|v| v as i64),
                claimed_by,
                now,
                id
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn fail_worker_stage(&self, id: &str, stage: &str, error_detail: &str) -> Result<(), String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE commands
             SET status = 'failed', result = ?1, error_detail = ?1, failed_stage = ?2, updated_at = ?3
             WHERE id = ?4",
            params![error_detail, stage, now, id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Re-queues stage 1 image generation while KEEPING all previous stage1_image files
    /// so the user can compare old and new images before picking which ones to turn into video.
    pub fn regenerate_images(
        &self,
        id: &str,
        req: &RegenerateImagesRequest,
    ) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, StageActionError> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self
            .conn
            .lock()
            .map_err(|e| StageActionError::Internal(e.to_string()))?;

        let existing: Option<(String, String, Option<String>, i64, Option<String>, i64, String)> = conn
            .query_row(
                "SELECT status, text, image_prompt, image_count, aspect_ratio, image_round, image_provider
                 FROM commands WHERE id = ?1",
                params![id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get::<_, Option<String>>(6)?
                            .unwrap_or_else(|| "muse".to_string()),
                    ))
                },
            )
            .optional()
            .map_err(|e| StageActionError::Internal(e.to_string()))?;

        let Some((status, text, cur_img_prompt, cur_count, cur_ratio, cur_round, cur_provider)) =
            existing
        else {
            return Ok(None);
        };

        if matches!(status.as_str(), "generating_image" | "generating_video") {
            return Err(StageActionError::Busy);
        }

        let next_prompt = req
            .image_prompt
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or(cur_img_prompt)
            .unwrap_or(text);

        let next_count = req
            .image_count
            .map(|v| v.clamp(1, 4) as i64)
            .unwrap_or_else(|| cur_count.clamp(1, 4));

        let next_ratio = req
            .aspect_ratio
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or(cur_ratio);

        let next_provider = req
            .image_provider
            .map(|p| p.as_str().to_string())
            .unwrap_or(cur_provider);

        let next_round = cur_round.max(0) + 1;

        conn.execute(
            "UPDATE commands
             SET execution_mode = 'muse2api',
                 status = 'pending_image',
                 image_prompt = ?1,
                 image_count = ?2,
                 aspect_ratio = ?3,
                 image_round = ?4,
                 image_provider = ?5,
                 raw_prompt = COALESCE(?6, raw_prompt),
                 progress = 0,
                 error_detail = NULL,
                 failed_stage = NULL,
                 updated_at = ?7
             WHERE id = ?8",
            params![
                next_prompt,
                next_count,
                next_ratio,
                next_round,
                next_provider,
                req.raw_prompt.map(|b| if b { 1i64 } else { 0i64 }),
                now,
                id
            ],
        )
        .map_err(|e| StageActionError::Internal(e.to_string()))?;

        drop(conn);
        self.get_command(id).map_err(StageActionError::Internal)
    }

    /// Approves stage 1 and transitions the task to `pending_video`, enforcing strict task-data isolation:
    /// every file_id in `selected_file_ids` MUST belong to `command_id = id`.
    pub fn approve_video(
        &self,
        id: &str,
        req: &ApproveVideoRequest,
    ) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, StageActionError> {
        if req.selected_file_ids.is_empty() {
            return Err(StageActionError::InvalidInput(
                "Cần chọn ít nhất 1 ảnh tham chiếu của Task để tạo video.".to_string(),
            ));
        }

        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self
            .conn
            .lock()
            .map_err(|e| StageActionError::Internal(e.to_string()))?;

        let existing: Option<(String, Option<String>, Option<i64>, Option<String>, String)> = conn
            .query_row(
                "SELECT status, video_prompt, video_duration, aspect_ratio, video_provider FROM commands WHERE id = ?1",
                params![id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get::<_, Option<String>>(4)?
                            .unwrap_or_else(|| "muse".to_string()),
                    ))
                },
            )
            .optional()
            .map_err(|e| StageActionError::Internal(e.to_string()))?;

        let Some((status, cur_video_prompt, cur_duration, cur_ratio, cur_video_provider)) = existing
        else {
            return Ok(None);
        };

        if matches!(status.as_str(), "generating_image" | "generating_video") {
            return Err(StageActionError::Busy);
        }

        let owned_files = load_files_for_command(&conn, id).map_err(StageActionError::Internal)?;
        let owned_ids: HashSet<&str> = owned_files.iter().map(|f| f.file_id.as_str()).collect();

        // Deduplicate while preserving selection order (1st selected image = start frame!)
        let mut deduped: Vec<String> = Vec::new();
        let mut seen = HashSet::new();
        for fid in &req.selected_file_ids {
            let trimmed = fid.trim();
            if trimmed.is_empty() {
                continue;
            }
            if !owned_ids.contains(trimmed) {
                return Err(StageActionError::InvalidFileOwner(format!(
                    "File '{trimmed}' không thuộc Task '{id}'!"
                )));
            }
            if seen.insert(trimmed.to_string()) {
                deduped.push(trimmed.to_string());
            }
        }

        if deduped.is_empty() {
            return Err(StageActionError::InvalidInput(
                "Danh sách ảnh đã chọn không hợp lệ.".to_string(),
            ));
        }
        if deduped.len() > 10 {
            return Err(StageActionError::InvalidInput(
                "Tối đa 10 file tham chiếu cho một lệnh tạo video.".to_string(),
            ));
        }

        let next_video_prompt = req
            .video_prompt
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or(cur_video_prompt);

        let next_duration: Option<i64> = match req.video_duration {
            Some(0) => None,
            Some(d) => Some(d as i64),
            None => cur_duration.filter(|&v| v > 0),
        };

        let next_ratio = req
            .aspect_ratio
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or(cur_ratio);

        let next_video_provider = req
            .video_provider
            .map(|p| p.as_str().to_string())
            .unwrap_or(cur_video_provider);

        let refs_json = serde_json::to_string(&deduped).unwrap_or_else(|_| "[]".to_string());

        conn.execute(
            "UPDATE commands
             SET execution_mode = 'muse2api',
                 status = 'pending_video',
                 selected_video_refs = ?1,
                 video_prompt = ?2,
                 video_duration = ?3,
                 aspect_ratio = ?4,
                 video_provider = ?5,
                 raw_prompt = COALESCE(?6, raw_prompt),
                 progress = 0,
                 error_detail = NULL,
                 failed_stage = NULL,
                 updated_at = ?7
             WHERE id = ?8",
            params![
                refs_json,
                next_video_prompt,
                next_duration,
                next_ratio,
                next_video_provider,
                req.raw_prompt.map(|b| if b { 1i64 } else { 0i64 }),
                now,
                id
            ],
        )
        .map_err(|e| StageActionError::Internal(e.to_string()))?;

        drop(conn);
        self.get_command(id).map_err(StageActionError::Internal)
    }

    pub fn retry_failed_command(
        &self,
        id: &str,
    ) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, StageActionError> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self
            .conn
            .lock()
            .map_err(|e| StageActionError::Internal(e.to_string()))?;

        let existing: Option<(String, String, String, Option<String>)> = conn
            .query_row(
                "SELECT status, execution_mode, task_kind, failed_stage FROM commands WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()
            .map_err(|e| StageActionError::Internal(e.to_string()))?;

        let Some((status, mode_s, kind_s, failed_stage)) = existing else {
            return Ok(None);
        };

        if status != "failed" {
            return Err(StageActionError::InvalidInput(
                "Chỉ có thể thử lại các Task đang ở trạng thái lỗi (failed).".to_string(),
            ));
        }

        let mode = ExecutionMode::from_str(&mode_s).unwrap_or(ExecutionMode::Muse2Api);
        let kind = TaskKind::from_str(&kind_s).unwrap_or(TaskKind::ImageToVideo);

        let next = match failed_stage.as_deref() {
            Some("video") => CommandStatus::PendingVideo,
            Some("image") => CommandStatus::PendingImage,
            _ => Self::initial_runnable_status(mode, kind),
        };

        conn.execute(
            "UPDATE commands
             SET status = ?1, progress = 0, error_detail = NULL, failed_stage = NULL, updated_at = ?2
             WHERE id = ?3",
            params![next.as_str(), now, id],
        )
        .map_err(|e| StageActionError::Internal(e.to_string()))?;

        drop(conn);
        self.get_command(id).map_err(StageActionError::Internal)
    }

    pub fn delete_command_file(
        &self,
        command_id: &str,
        file_id: &str,
    ) -> Result<Option<StoredFileRow>, String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let files = load_files_for_command(&conn, command_id)?;
        let Some(target) = files.into_iter().find(|f| f.file_id == file_id) else {
            return Ok(None);
        };

        conn.execute(
            "DELETE FROM command_files WHERE command_id = ?1 AND file_id = ?2",
            params![command_id, file_id],
        )
        .map_err(|e| e.to_string())?;

        // Also clean file_id out of selected_video_refs if present
        if let Ok(Some(refs_json)) = conn
            .query_row(
                "SELECT selected_video_refs FROM commands WHERE id = ?1",
                params![command_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
        {
            let mut refs: Vec<String> = serde_json::from_str(&refs_json).unwrap_or_default();
            let before = refs.len();
            refs.retain(|r| r != file_id);
            if refs.len() != before {
                let updated = serde_json::to_string(&refs).unwrap_or_else(|_| "[]".to_string());
                let _ = conn.execute(
                    "UPDATE commands SET selected_video_refs = ?1, updated_at = ?2 WHERE id = ?3",
                    params![updated, now, command_id],
                );
            }
        }

        let _ = conn.execute(
            "UPDATE commands SET updated_at = ?1 WHERE id = ?2",
            params![now, command_id],
        );

        Ok(Some(target))
    }

    pub fn delete_command(&self, id: &str) -> Result<Option<Vec<StoredFileRow>>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let exists: Option<String> = conn
            .query_row("SELECT id FROM commands WHERE id = ?1", params![id], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        if exists.is_none() {
            return Ok(None);
        }
        let files = load_files_for_command(&conn, id)?;
        conn.execute("DELETE FROM commands WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(Some(files))
    }

    /// Clears history records matching `statuses` (or all non-running tasks when `"all"` is given).
    pub fn clear_history(&self, statuses: &[String]) -> Result<(usize, Vec<StoredFileRow>), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let targets: Vec<String> = if statuses.is_empty() {
            vec!["done".to_string(), "failed".to_string()]
        } else if statuses.iter().any(|s| s.eq_ignore_ascii_case("all")) {
            vec![
                "done".to_string(),
                "failed".to_string(),
                "awaiting_review".to_string(),
                "pending".to_string(),
                "pending_image".to_string(),
                "pending_video".to_string(),
                "draft".to_string(),
            ]
        } else {
            statuses
                .iter()
                .filter(|s| {
                    !matches!(
                        s.as_str(),
                        "processing" | "generating_image" | "generating_video"
                    )
                })
                .cloned()
                .collect()
        };

        if targets.is_empty() {
            return Ok((0, vec![]));
        }

        let mut all_ids: Vec<String> = Vec::new();
        for st in &targets {
            let mut stmt = conn
                .prepare("SELECT id FROM commands WHERE status = ?1")
                .map_err(|e| e.to_string())?;
            let ids = stmt
                .query_map(params![st], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            all_ids.extend(ids);
        }

        let mut deleted_files = Vec::new();
        for id in &all_ids {
            if let Ok(files) = load_files_for_command(&conn, id) {
                deleted_files.extend(files);
            }
            let _ = conn.execute("DELETE FROM commands WHERE id = ?1", params![id]);
        }

        Ok((all_ids.len(), deleted_files))
    }

    pub fn add_file(&self, row: &StoredFileRow) -> Result<(), String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO command_files
             (file_id, command_id, filename, size, content_type, direction, stage, round, storage_key, external_url, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                row.file_id,
                row.command_id,
                row.filename,
                row.size as i64,
                row.content_type,
                row.direction.as_str(),
                row.stage.as_str(),
                row.round as i64,
                row.storage_key,
                row.external_url,
                now
            ],
        )
        .map_err(|e| format!("DB insert file failed: {e}"))?;

        conn.execute(
            "UPDATE commands SET updated_at = ?1 WHERE id = ?2",
            params![now, row.command_id],
        )
        .map_err(|e| e.to_string())?;

        Ok(())
    }

    pub fn update_file_external_url(&self, file_id: &str, external_url: &str, actual_size: Option<u64>) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if let Some(sz) = actual_size {
            conn.execute(
                "UPDATE command_files SET external_url = ?1, size = ?2 WHERE file_id = ?3",
                params![external_url, sz as i64, file_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE command_files SET external_url = ?1 WHERE file_id = ?2",
                params![external_url, file_id],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn submit_result(
        &self,
        id: &str,
        status: CommandStatus,
        result_text: &str,
    ) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, SubmitResultError> {
        if !matches!(status, CommandStatus::Done | CommandStatus::Failed) {
            return Err(SubmitResultError::InvalidStatus);
        }

        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self
            .conn
            .lock()
            .map_err(|e| SubmitResultError::Internal(e.to_string()))?;

        let existing: Option<String> = conn
            .query_row("SELECT status FROM commands WHERE id = ?1", params![id], |r| r.get(0))
            .optional()
            .map_err(|e| SubmitResultError::Internal(e.to_string()))?;

        let Some(cur_status) = existing else {
            return Ok(None);
        };

        if cur_status == "done" || cur_status == "failed" {
            return Err(SubmitResultError::AlreadyFinalized);
        }

        conn.execute(
            "UPDATE commands SET status = ?1, result = ?2, progress = 100, updated_at = ?3 WHERE id = ?4",
            params![status.as_str(), result_text, now, id],
        )
        .map_err(|e| SubmitResultError::Internal(e.to_string()))?;

        drop(conn);
        self.get_command(id).map_err(SubmitResultError::Internal)
    }

    /// Requeue commands stuck in running states longer than `timeout_secs`.
    pub fn recover_stuck_commands(&self, timeout_secs: i64) -> Result<usize, String> {
        let cutoff = (Utc::now() - Duration::seconds(timeout_secs))
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let c1 = conn
            .execute(
                "UPDATE commands
                 SET status = 'pending', claimed_by = NULL, claimed_at = NULL, updated_at = ?1
                 WHERE status = 'processing' AND claimed_at IS NOT NULL AND claimed_at < ?2",
                params![now, cutoff],
            )
            .map_err(|e| e.to_string())?;
        let c2 = conn
            .execute(
                "UPDATE commands
                 SET status = 'pending_image', claimed_at = NULL, updated_at = ?1
                 WHERE status = 'generating_image' AND claimed_at IS NOT NULL AND claimed_at < ?2",
                params![now, cutoff],
            )
            .map_err(|e| e.to_string())?;
        let c3 = conn
            .execute(
                "UPDATE commands
                 SET status = 'pending_video', claimed_at = NULL, updated_at = ?1
                 WHERE status = 'generating_video' AND claimed_at IS NOT NULL AND claimed_at < ?2",
                params![now, cutoff],
            )
            .map_err(|e| e.to_string())?;
        Ok(c1 + c2 + c3)
    }

    /// On server startup, re-queue any interrupted muse2api generating jobs from a previous crash/restart.
    pub fn recover_interrupted_worker_jobs(&self) -> Result<usize, String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let c1 = conn
            .execute(
                "UPDATE commands SET status = 'pending_image', claimed_at = NULL, updated_at = ?1
                 WHERE execution_mode = 'muse2api' AND status = 'generating_image'",
                params![now],
            )
            .map_err(|e| e.to_string())?;
        let c2 = conn
            .execute(
                "UPDATE commands SET status = 'pending_video', claimed_at = NULL, updated_at = ?1
                 WHERE execution_mode = 'muse2api' AND status = 'generating_video'",
                params![now],
            )
            .map_err(|e| e.to_string())?;
        Ok(c1 + c2)
    }

    pub fn get_runtime_secrets(&self, defaults: &RuntimeSecrets) -> RuntimeSecrets {
        let Ok(conn) = self.conn.lock() else {
            return defaults.clone();
        };
        let row: Option<(
            Option<String>,
            Option<String>,
            Option<String>,
            Option<i64>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
        )> = conn
            .query_row(
                "SELECT execution_mode, muse2api_url, muse2api_key, worker_concurrency, flow2api_url, flow2api_key, flow2api_admin_user, flow2api_admin_pass FROM runtime_settings WHERE id = 1",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                        r.get(7)?,
                    ))
                },
            )
            .optional()
            .ok()
            .flatten();

        let Some((
            mode_s,
            url_s,
            key_s,
            conc,
            flow_url_s,
            flow_key_s,
            flow_user_s,
            flow_pass_s,
        )) = row
        else {
            return defaults.clone();
        };

        RuntimeSecrets {
            execution_mode: mode_s
                .as_deref()
                .and_then(ExecutionMode::from_str)
                .unwrap_or(defaults.execution_mode),
            muse2api_url: url_s
                .map(|s| s.trim().trim_end_matches('/').to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| defaults.muse2api_url.clone()),
            muse2api_key: key_s
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| defaults.muse2api_key.clone()),
            flow2api_url: flow_url_s
                .map(|s| s.trim().trim_end_matches('/').to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| defaults.flow2api_url.clone()),
            flow2api_key: flow_key_s
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| defaults.flow2api_key.clone()),
            flow2api_admin_user: flow_user_s
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| defaults.flow2api_admin_user.clone()),
            flow2api_admin_pass: flow_pass_s
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| defaults.flow2api_admin_pass.clone()),
            worker_concurrency: conc
                .map(|v| (v as u32).clamp(1, 16))
                .unwrap_or(defaults.worker_concurrency),
        }
    }

    pub fn get_runtime_settings_public(&self, defaults: &RuntimeSecrets) -> RuntimeBridgeSettings {
        let sec = self.get_runtime_secrets(defaults);
        RuntimeBridgeSettings {
            execution_mode: sec.execution_mode,
            muse2api_url: sec.muse2api_url,
            muse2api_key_set: !sec.muse2api_key.trim().is_empty(),
            worker_concurrency: sec.worker_concurrency,
            flow2api_url: sec.flow2api_url,
            flow2api_key_set: !sec.flow2api_key.trim().is_empty(),
            flow2api_admin_user: sec.flow2api_admin_user,
            flow2api_admin_pass_set: !sec.flow2api_admin_pass.trim().is_empty(),
        }
    }

    pub fn update_runtime_settings(
        &self,
        defaults: &RuntimeSecrets,
        patch: &UpdateRuntimeBridgeSettings,
    ) -> Result<RuntimeBridgeSettings, String> {
        let cur = self.get_runtime_secrets(defaults);
        let next_mode = patch.execution_mode.unwrap_or(cur.execution_mode);
        let next_url = patch
            .muse2api_url
            .as_deref()
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or(cur.muse2api_url);
        let next_key = patch
            .muse2api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or(cur.muse2api_key);
        let next_flow_url = patch
            .flow2api_url
            .as_deref()
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or(cur.flow2api_url);
        let next_flow_key = patch
            .flow2api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or(cur.flow2api_key);
        let next_flow_user = patch
            .flow2api_admin_user
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or(cur.flow2api_admin_user);
        let next_flow_pass = patch
            .flow2api_admin_pass
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or(cur.flow2api_admin_pass);
        let next_conc = patch
            .worker_concurrency
            .map(|v| v.clamp(1, 16))
            .unwrap_or(cur.worker_concurrency);

        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO runtime_settings (id, execution_mode, muse2api_url, muse2api_key, flow2api_url, flow2api_key, flow2api_admin_user, flow2api_admin_pass, worker_concurrency, updated_at)
             VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
                execution_mode = excluded.execution_mode,
                muse2api_url = excluded.muse2api_url,
                muse2api_key = excluded.muse2api_key,
                flow2api_url = excluded.flow2api_url,
                flow2api_key = excluded.flow2api_key,
                flow2api_admin_user = excluded.flow2api_admin_user,
                flow2api_admin_pass = excluded.flow2api_admin_pass,
                worker_concurrency = excluded.worker_concurrency,
                updated_at = excluded.updated_at",
            params![
                next_mode.as_str(),
                next_url,
                next_key,
                next_flow_url,
                next_flow_key,
                next_flow_user,
                next_flow_pass,
                next_conc as i64,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        drop(conn);
        Ok(self.get_runtime_settings_public(defaults))
    }

    pub fn touch_heartbeat(&self) -> Result<BridgeControlState, String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE bridge_state SET active = 1, stop_poll = 0, last_heartbeat_at = ?1, updated_at = ?1 WHERE id = 1",
            params![now],
        )
        .map_err(|e| e.to_string())?;
        Ok(BridgeControlState {
            active: true,
            stop_poll: false,
            last_heartbeat_at: Some(now.clone()),
            updated_at: now,
        })
    }

    pub fn set_bridge_control(&self, active: bool, stop_poll: bool) -> Result<BridgeControlState, String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE bridge_state SET active = ?1, stop_poll = ?2, updated_at = ?3 WHERE id = 1",
            params![if active { 1 } else { 0 }, if stop_poll { 1 } else { 0 }, now],
        )
        .map_err(|e| e.to_string())?;
        drop(conn);
        self.get_bridge_state(600)
    }

    pub fn get_bridge_state(&self, heartbeat_timeout_secs: i64) -> Result<BridgeControlState, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut state = conn
            .query_row(
                "SELECT active, stop_poll, last_heartbeat_at, updated_at FROM bridge_state WHERE id = 1",
                [],
                |r| {
                    Ok(BridgeControlState {
                        active: r.get::<_, i64>(0)? != 0,
                        stop_poll: r.get::<_, i64>(1)? != 0,
                        last_heartbeat_at: r.get(2)?,
                        updated_at: r.get(3)?,
                    })
                },
            )
            .map_err(|e| e.to_string())?;

        if state.active {
            if let Some(ref hb) = state.last_heartbeat_at {
                if let Ok(ts) = DateTime::parse_from_rfc3339(hb) {
                    let age = Utc::now().signed_duration_since(ts.with_timezone(&Utc)).num_seconds();
                    if age > heartbeat_timeout_secs {
                        state.active = false;
                    }
                }
            }
        }

        Ok(state)
    }
}

pub enum ClaimError {
    AlreadyClaimed,
    NotAllowedForAccount,
    Internal(String),
}

pub enum SubmitResultError {
    InvalidStatus,
    AlreadyFinalized,
    Internal(String),
}

#[derive(Debug)]
pub enum StageActionError {
    Busy,
    InvalidInput(String),
    InvalidFileOwner(String),
    Internal(String),
}

fn row_to_command(r: &rusqlite::Row) -> rusqlite::Result<CommandRecord> {
    let allowed_json: String = r.get(4)?;
    let allowed_accounts: Vec<String> = serde_json::from_str(&allowed_json).unwrap_or_default();
    let status_str: String = r.get(6)?;
    let mode_str: String = r.get(11)?;
    let kind_str: String = r.get(12)?;
    let selected_json: String = r.get(18)?;
    let selected_video_refs: Vec<String> = serde_json::from_str(&selected_json).unwrap_or_default();
    let img_prov_str: Option<String> = r.get(25).ok().flatten();
    let vid_prov_str: Option<String> = r.get(26).ok().flatten();
    let raw_prompt_int: i64 = r.get::<_, Option<i64>>(27).ok().flatten().unwrap_or(0);

    Ok(CommandRecord {
        id: r.get(0)?,
        text: r.get(1)?,
        source: r.get(2)?,
        batch_id: r.get(3)?,
        allowed_accounts,
        claimed_by: r.get(5)?,
        status: CommandStatus::from_str(&status_str).unwrap_or(CommandStatus::Pending),
        result: r.get(7)?,
        files: vec![],
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
        claimed_at: r.get(10)?,
        execution_mode: ExecutionMode::from_str(&mode_str).unwrap_or(ExecutionMode::AgentPoll),
        task_kind: TaskKind::from_str(&kind_str).unwrap_or(TaskKind::LegacyPoll),
        image_provider: img_prov_str
            .as_deref()
            .and_then(MediaProvider::from_str)
            .unwrap_or(MediaProvider::Muse),
        video_provider: vid_prov_str
            .as_deref()
            .and_then(MediaProvider::from_str)
            .unwrap_or(MediaProvider::Muse),
        raw_prompt: raw_prompt_int != 0,
        image_prompt: r.get(13)?,
        video_prompt: r.get(14)?,
        image_count: r.get::<_, i64>(15)?.clamp(1, 4) as u32,
        aspect_ratio: r.get(16)?,
        video_duration: r.get::<_, Option<i64>>(17)?.filter(|&v| v > 0).map(|v| v as u32),
        selected_video_refs,
        progress: r.get::<_, i64>(19)?.clamp(0, 100) as u32,
        image_round: r.get::<_, i64>(20)?.max(0) as u32,
        queue_ms: r.get::<_, Option<i64>>(21)?.map(|v| v.max(0) as u64),
        gen_ms: r.get::<_, Option<i64>>(22)?.map(|v| v.max(0) as u64),
        error_detail: r.get(23)?,
        failed_stage: r.get(24)?,
    })
}

fn load_files_for_command(conn: &Connection, command_id: &str) -> Result<Vec<StoredFileRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT file_id, command_id, filename, size, content_type, direction, stage, round, storage_key, external_url
             FROM command_files WHERE command_id = ?1 ORDER BY rowid ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![command_id], |r| {
            let dir_str: String = r.get(5)?;
            let stage_str: String = r.get(6)?;
            let direction = FileDirection::from_str(&dir_str).unwrap_or(FileDirection::Output);
            let default_stage = match direction {
                FileDirection::Input => FileStage::Input,
                FileDirection::Output => FileStage::Output,
            };
            Ok(StoredFileRow {
                file_id: r.get(0)?,
                command_id: r.get(1)?,
                filename: r.get(2)?,
                size: r.get::<_, i64>(3)?.max(0) as u64,
                content_type: r.get(4)?,
                direction,
                stage: FileStage::from_str(&stage_str).unwrap_or(default_stage),
                round: r.get::<_, i64>(7)?.max(0) as u32,
                storage_key: r.get(8)?,
                external_url: r.get(9)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(rows)
}

pub fn attach_signed_files(
    mut cmd: CommandRecord,
    rows: Vec<StoredFileRow>,
    sign_fn: impl Fn(&StoredFileRow) -> String,
) -> CommandRecord {
    cmd.files = rows
        .into_iter()
        .map(|f| {
            let download_url = sign_fn(&f);
            CommandFile {
                file_id: f.file_id,
                filename: f.filename,
                size: f.size,
                content_type: f.content_type,
                direction: f.direction,
                stage: f.stage,
                round: f.round,
                key: f.storage_key,
                download_url,
            }
        })
        .collect();
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db() -> Database {
        let p = std::env::temp_dir().join(format!(
            "muse_bridge_test_{}.db",
            uuid::Uuid::new_v4().simple()
        ));
        Database::open(p.to_str().unwrap()).expect("open temp db")
    }

    #[test]
    fn two_stage_isolation_and_regenerate_keeps_old_images() {
        let db = temp_db();
        let cmd_a = db
            .create_command(NewCommandParams {
                id: "task_a",
                text: "tạo ảnh sản phẩm",
                source: "desktop",
                batch_id: Some("b1"),
                allowed_accounts: &[],
                execution_mode: ExecutionMode::Muse2Api,
                task_kind: TaskKind::ImageToVideo,
                image_provider: MediaProvider::Muse,
                video_provider: MediaProvider::Muse,
                raw_prompt: false,
                image_prompt: Some("chụp studio"),
                video_prompt: Some("xoay 360"),
                image_count: 2,
                aspect_ratio: Some("9:16"),
                video_duration: Some(6),
                defer_start: true,
            })
            .unwrap();
        assert_eq!(cmd_a.status, CommandStatus::Draft);

        let cmd_b = db
            .create_command(NewCommandParams {
                id: "task_b",
                text: "task b",
                source: "desktop",
                batch_id: None,
                allowed_accounts: &[],
                execution_mode: ExecutionMode::Muse2Api,
                task_kind: TaskKind::ImageToVideo,
                image_provider: MediaProvider::Muse,
                video_provider: MediaProvider::Muse,
                raw_prompt: false,
                image_prompt: Some("b"),
                video_prompt: None,
                image_count: 1,
                aspect_ratio: None,
                video_duration: None,
                defer_start: false,
            })
            .unwrap();
        assert_eq!(cmd_b.status, CommandStatus::PendingImage);

        // Upload input + stage1 images to A and B
        db.add_file(&StoredFileRow {
            file_id: "f_a_in".into(),
            command_id: "task_a".into(),
            filename: "prod.png".into(),
            size: 100,
            content_type: "image/png".into(),
            direction: FileDirection::Input,
            stage: FileStage::Input,
            round: 0,
            storage_key: "commands/task_a/f_a_in".into(),
            external_url: None,
        })
        .unwrap();
        db.add_file(&StoredFileRow {
            file_id: "f_a_img1".into(),
            command_id: "task_a".into(),
            filename: "s1.webp".into(),
            size: 200,
            content_type: "image/webp".into(),
            direction: FileDirection::Output,
            stage: FileStage::Stage1Image,
            round: 1,
            storage_key: "commands/task_a/f_a_img1".into(),
            external_url: None,
        })
        .unwrap();
        db.add_file(&StoredFileRow {
            file_id: "f_b_img1".into(),
            command_id: "task_b".into(),
            filename: "b1.webp".into(),
            size: 200,
            content_type: "image/webp".into(),
            direction: FileDirection::Output,
            stage: FileStage::Stage1Image,
            round: 1,
            storage_key: "commands/task_b/f_b_img1".into(),
            external_url: None,
        })
        .unwrap();

        let (started, _) = db.start_draft_command("task_a").unwrap().unwrap();
        assert_eq!(started.status, CommandStatus::PendingImage);

        // Move A to awaiting_review
        db.finish_image_stage("task_a", CommandStatus::AwaitingReview, "2 ảnh", Some(10), Some(50), Some("acc1"))
            .unwrap();

        // Regenerate keeps old image and increments round
        let (regen, regen_files) = db
            .regenerate_images(
                "task_a",
                &RegenerateImagesRequest {
                    image_prompt: Some("chụp studio ánh nắng".into()),
                    image_count: Some(2),
                    aspect_ratio: None,
                    image_provider: None,
                    raw_prompt: None,
                },
            )
            .unwrap()
            .unwrap();
        assert_eq!(regen.status, CommandStatus::PendingImage);
        assert_eq!(regen.image_round, 2);
        assert!(regen_files.iter().any(|f| f.file_id == "f_a_img1"));

        // Add round-2 image
        db.add_file(&StoredFileRow {
            file_id: "f_a_img2".into(),
            command_id: "task_a".into(),
            filename: "s2.webp".into(),
            size: 220,
            content_type: "image/webp".into(),
            direction: FileDirection::Output,
            stage: FileStage::Stage1Image,
            round: 2,
            storage_key: "commands/task_a/f_a_img2".into(),
            external_url: None,
        })
        .unwrap();
        db.finish_image_stage("task_a", CommandStatus::AwaitingReview, "ok", None, None, None)
            .unwrap();

        // Cross-task file_id MUST be rejected!
        let cross_err = db.approve_video(
            "task_a",
            &ApproveVideoRequest {
                selected_file_ids: vec!["f_b_img1".into()],
                video_prompt: Some("test".into()),
                video_duration: Some(6),
                aspect_ratio: Some("9:16".into()),
                video_provider: None,
                raw_prompt: None,
            },
        );
        assert!(matches!(cross_err, Err(StageActionError::InvalidFileOwner(_))));

        // Selecting multiple images belonging to task_a succeeds in exact order
        let (approved, _) = db
            .approve_video(
                "task_a",
                &ApproveVideoRequest {
                    selected_file_ids: vec!["f_a_img2".into(), "f_a_img1".into()],
                    video_prompt: Some("chuyển cảnh mượt".into()),
                    video_duration: Some(8),
                    aspect_ratio: Some("16:9".into()),
                    video_provider: None,
                    raw_prompt: None,
                },
            )
            .unwrap()
            .unwrap();
        assert_eq!(approved.status, CommandStatus::PendingVideo);
        assert_eq!(approved.selected_video_refs, vec!["f_a_img2", "f_a_img1"]);
        assert_eq!(approved.video_duration, Some(8));

        // Delete an individual image file cleanly
        let deleted = db.delete_command_file("task_a", "f_a_img1").unwrap();
        assert!(deleted.is_some());
        let (after_del, files_after) = db.get_command("task_a").unwrap().unwrap();
        assert_eq!(after_del.selected_video_refs, vec!["f_a_img2"]);
        assert!(!files_after.iter().any(|f| f.file_id == "f_a_img1"));
    }
}
