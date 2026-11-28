use chrono::{Duration, Utc};
use muse_shared::{CommandFile, CommandRecord, CommandStatus, FileDirection};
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
            ",
        )
        .map_err(|e| format!("Failed to migrate SQLite: {e}"))?;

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
    ) -> Result<CommandRecord, String> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO commands (id, text, source, batch_id, status, result, created_at, updated_at, claimed_at)
             VALUES (?1, ?2, ?3, ?4, 'pending', NULL, ?5, ?5, NULL)",
            params![id, text, source, batch_id, now],
        )
        .map_err(|e| format!("DB insert command failed: {e}"))?;

        Ok(CommandRecord {
            id: id.to_string(),
            text: text.to_string(),
            source: source.to_string(),
            batch_id: batch_id.map(str::to_string),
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
                "SELECT id, text, source, batch_id, status, result, created_at, updated_at, claimed_at
                 FROM commands WHERE id = ?1",
                params![id],
                |r| {
                    let status_str: String = r.get(4)?;
                    Ok(CommandRecord {
                        id: r.get(0)?,
                        text: r.get(1)?,
                        source: r.get(2)?,
                        batch_id: r.get(3)?,
                        status: CommandStatus::from_str(&status_str).unwrap_or(CommandStatus::Pending),
                        result: r.get(5)?,
                        files: vec![],
                        created_at: r.get(6)?,
                        updated_at: r.get(7)?,
                        claimed_at: r.get(8)?,
                    })
                },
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
    ) -> Result<Vec<(CommandRecord, Vec<StoredFileRow>)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut results = Vec::new();

        // BE-REQUIREMENTS 4.3: status=pending must be FIFO (oldest first), max 20
        let (sql, is_filtered) = match status_filter {
            Some(CommandStatus::Pending) => (
                "SELECT id, text, source, batch_id, status, result, created_at, updated_at, claimed_at
                 FROM commands WHERE status = ?1 ORDER BY created_at ASC, rowid ASC LIMIT 20",
                true,
            ),
            Some(_) => (
                "SELECT id, text, source, batch_id, status, result, created_at, updated_at, claimed_at
                 FROM commands WHERE status = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 200",
                true,
            ),
            None => (
                "SELECT id, text, source, batch_id, status, result, created_at, updated_at, claimed_at
                 FROM commands ORDER BY created_at DESC, rowid DESC LIMIT 200",
                false,
            ),
        };

        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let mapper = |r: &rusqlite::Row| -> rusqlite::Result<CommandRecord> {
            let status_str: String = r.get(4)?;
            Ok(CommandRecord {
                id: r.get(0)?,
                text: r.get(1)?,
                source: r.get(2)?,
                batch_id: r.get(3)?,
                status: CommandStatus::from_str(&status_str).unwrap_or(CommandStatus::Pending),
                result: r.get(5)?,
                files: vec![],
                created_at: r.get(6)?,
                updated_at: r.get(7)?,
                claimed_at: r.get(8)?,
            })
        };

        let cmds: Vec<CommandRecord> = if is_filtered {
            let s = status_filter.unwrap().as_str();
            stmt.query_map(params![s], mapper)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        } else {
            stmt.query_map([], mapper)
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };

        for cmd in cmds {
            let files = load_files_for_command(&conn, &cmd.id)?;
            results.push((cmd, files));
        }

        Ok(results)
    }

    /// Atomic claim: returns Ok(Some(..)) if claimed, Ok(None) if command does not exist,
    /// Err("already_claimed") if command exists but is not pending.
    pub fn claim_command(
        &self,
        id: &str,
    ) -> Result<Option<(CommandRecord, Vec<StoredFileRow>)>, ClaimError> {
        let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let conn = self.conn.lock().map_err(|e| ClaimError::Internal(e.to_string()))?;

        let existing: Option<String> = conn
            .query_row("SELECT status FROM commands WHERE id = ?1", params![id], |r| r.get(0))
            .optional()
            .map_err(|e| ClaimError::Internal(e.to_string()))?;

        let Some(status) = existing else {
            return Ok(None);
        };

        if status != "pending" {
            return Err(ClaimError::AlreadyClaimed);
        }

        let affected = conn
            .execute(
                "UPDATE commands SET status = 'processing', claimed_at = ?1, updated_at = ?1
                 WHERE id = ?2 AND status = 'pending'",
                params![now, id],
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
                 SET status = 'pending', claimed_at = NULL, updated_at = ?1
                 WHERE status = 'processing' AND claimed_at IS NOT NULL AND claimed_at < ?2",
                params![now, cutoff],
            )
            .map_err(|e| e.to_string())?;
        Ok(count)
    }
}

pub enum ClaimError {
    AlreadyClaimed,
    Internal(String),
}

pub enum SubmitResultError {
    InvalidStatus,
    AlreadyFinalized,
    Internal(String),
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
