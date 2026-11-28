use chrono::{DateTime, Duration, Utc};
use muse_shared::{BridgeControlState, CommandFile, CommandRecord, CommandStatus, FileDirection};
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone)]
pub struct StoredFileRow {
    pub file_id: String,
    pub command_id: String,
    pub filename: String,
    pub size: u64,
    pub content_type: String,
    pub direction: FileDirection,
    pub storage_key: String,
    pub external_url: Option<String>,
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
                claimed_at TEXT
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
        let _ = conn.execute(
            "ALTER TABLE commands ADD COLUMN allowed_accounts TEXT NOT NULL DEFAULT '[]'",
            [],
        );
        let _ = conn.execute("ALTER TABLE commands ADD COLUMN claimed_by TEXT", []);

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn create_command(
        &self,
        id: &str,
        text: &str,
        source: &str,
        batch_id: Option<&str>,
        allowed_accounts: &[String],
    ) -> Result<CommandRecord, String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let allowed_json =
            serde_json::to_string(allowed_accounts).unwrap_or_else(|_| "[]".to_string());
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO commands
             (id, text, source, batch_id, allowed_accounts, claimed_by, status, result, created_at, updated_at, claimed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, NULL, 'pending', NULL, ?6, ?6, NULL)",
            params![id, text, source, batch_id, allowed_json, now],
        )
        .map_err(|e| format!("DB insert command failed: {e}"))?;

        Ok(CommandRecord {
            id: id.to_string(),
            text: text.to_string(),
            source: source.to_string(),
            batch_id: batch_id.map(str::to_string),
            allowed_accounts: allowed_accounts.to_vec(),
            claimed_by: None,
            status: CommandStatus::Pending,
            result: None,
            files: vec![],
            created_at: now.clone(),
            updated_at: now,
            claimed_at: None,
        })
    }

    pub fn get_command(&self, id: &str) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let row = conn
            .query_row(
                "SELECT id, text, source, batch_id, allowed_accounts, claimed_by, status, result, created_at, updated_at, claimed_at
                 FROM commands WHERE id = ?1",
                params![id],
                row_to_command,
            )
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

        // BE-REQUIREMENTS 4.3: status=pending must be FIFO (oldest first)
        let (sql, is_filtered) = match status_filter {
            Some(CommandStatus::Pending) => (
                "SELECT id, text, source, batch_id, allowed_accounts, claimed_by, status, result, created_at, updated_at, claimed_at
                 FROM commands WHERE status = ?1 ORDER BY created_at ASC, rowid ASC LIMIT 100",
                true,
            ),
            Some(_) => (
                "SELECT id, text, source, batch_id, allowed_accounts, claimed_by, status, result, created_at, updated_at, claimed_at
                 FROM commands WHERE status = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 200",
                true,
            ),
            None => (
                "SELECT id, text, source, batch_id, allowed_accounts, claimed_by, status, result, created_at, updated_at, claimed_at
                 FROM commands ORDER BY created_at DESC, rowid DESC LIMIT 200",
                false,
            ),
        };

        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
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

    /// Atomic claim: returns Ok(Some(..)) if claimed, Ok(None) if command does not exist,
    /// Err(AlreadyClaimed) if command exists but is not pending.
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

        // Enforce account restriction if both allowed_accounts and claimed_by are specified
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

    pub fn add_file(&self, row: &StoredFileRow) -> Result<(), String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO command_files
             (file_id, command_id, filename, size, content_type, direction, storage_key, external_url, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                row.file_id,
                row.command_id,
                row.filename,
                row.size as i64,
                row.content_type,
                row.direction.as_str(),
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
            "UPDATE commands SET status = ?1, result = ?2, updated_at = ?3 WHERE id = ?4",
            params![status.as_str(), result_text, now, id],
        )
        .map_err(|e| SubmitResultError::Internal(e.to_string()))?;

        drop(conn);
        self.get_command(id).map_err(SubmitResultError::Internal)
    }

    /// Requeue commands stuck in `processing` longer than `timeout_secs`.
    pub fn recover_stuck_commands(&self, timeout_secs: i64) -> Result<usize, String> {
        let cutoff = (Utc::now() - Duration::seconds(timeout_secs))
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let count = conn
            .execute(
                "UPDATE commands
                 SET status = 'pending', claimed_by = NULL, claimed_at = NULL, updated_at = ?1
                 WHERE status = 'processing' AND claimed_at IS NOT NULL AND claimed_at < ?2",
                params![now, cutoff],
            )
            .map_err(|e| e.to_string())?;
        Ok(count)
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

    /// Reads bridge control state. If Desktop app previously sent a heartbeat and stopped
    /// sending heartbeats for > `heartbeat_timeout_secs` (default 10 min), auto-pauses (`active = false`).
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

fn row_to_command(r: &rusqlite::Row) -> rusqlite::Result<CommandRecord> {
    let allowed_json: String = r.get(4)?;
    let allowed_accounts: Vec<String> = serde_json::from_str(&allowed_json).unwrap_or_default();
    let status_str: String = r.get(6)?;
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
    })
}

fn load_files_for_command(conn: &Connection, command_id: &str) -> Result<Vec<StoredFileRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT file_id, command_id, filename, size, content_type, direction, storage_key, external_url
             FROM command_files WHERE command_id = ?1 ORDER BY rowid ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![command_id], |r| {
            let dir_str: String = r.get(5)?;
            Ok(StoredFileRow {
                file_id: r.get(0)?,
                command_id: r.get(1)?,
                filename: r.get(2)?,
                size: r.get::<_, i64>(3)?.max(0) as u64,
                content_type: r.get(4)?,
                direction: FileDirection::from_str(&dir_str).unwrap_or(FileDirection::Output),
                storage_key: r.get(6)?,
                external_url: r.get(7)?,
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
                key: f.storage_key,
                download_url,
            }
        })
        .collect();
    cmd
}
