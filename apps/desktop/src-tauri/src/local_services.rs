use crate::config::{
    default_local_bridge_token, default_local_data_dir, default_local_muse2api_key, load_settings,
    DesktopSettings,
};
use chrono::Local;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

const MAX_LOG_LINES: usize = 1500;
const SERVICE_IDS: [&str; 3] = ["bridge", "muse2api", "flow2api"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServiceLogEntry {
    pub ts: String,
    pub level: String,
    pub stream: String,
    pub line: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServiceStatusInfo {
    pub id: String,
    pub name: String,
    pub status: String, // "stopped" | "starting" | "running" | "error"
    pub pid: Option<u32>,
    pub port: u16,
    pub url: String,
    pub message: String,
    pub log_count: usize,
}

struct ServiceRuntime {
    id: &'static str,
    name: &'static str,
    port: u16,
    url: &'static str,
    status: String,
    pid: Option<u32>,
    message: String,
    stop_requested: bool,
    logs: VecDeque<ServiceLogEntry>,
}

impl ServiceRuntime {
    fn new(id: &'static str, name: &'static str, port: u16, url: &'static str) -> Self {
        Self {
            id,
            name,
            port,
            url,
            status: "stopped".to_string(),
            pid: None,
            message: "Chưa khởi chạy".to_string(),
            stop_requested: false,
            logs: VecDeque::with_capacity(256),
        }
    }

    fn snapshot(&self) -> ServiceStatusInfo {
        ServiceStatusInfo {
            id: self.id.to_string(),
            name: self.name.to_string(),
            status: self.status.clone(),
            pid: self.pid,
            port: self.port,
            url: self.url.to_string(),
            message: self.message.clone(),
            log_count: self.logs.len(),
        }
    }
}

pub struct LocalServicesManager {
    app: OnceLock<AppHandle>,
    services: Mutex<HashMap<&'static str, ServiceRuntime>>,
}

static MANAGER: OnceLock<Arc<LocalServicesManager>> = OnceLock::new();

pub fn manager() -> Arc<LocalServicesManager> {
    MANAGER
        .get_or_init(|| {
            let mut map = HashMap::new();
            map.insert(
                "bridge",
                ServiceRuntime::new("bridge", "Bridge Server", 8080, "http://127.0.0.1:8080"),
            );
            map.insert(
                "muse2api",
                ServiceRuntime::new("muse2api", "Muse2API", 18610, "http://127.0.0.1:18610"),
            );
            map.insert(
                "flow2api",
                ServiceRuntime::new("flow2api", "Flow2API", 8000, "http://127.0.0.1:8000"),
            );
            Arc::new(LocalServicesManager {
                app: OnceLock::new(),
                services: Mutex::new(map),
            })
        })
        .clone()
}

pub fn init_app_handle(app: AppHandle) {
    let mgr = manager();
    let _ = mgr.app.set(app);
}

fn canonical_service_id(id: &str) -> Result<&'static str, String> {
    match id.trim().to_ascii_lowercase().as_str() {
        "bridge" | "bridge-server" | "muse-bridge-server" => Ok("bridge"),
        "muse2api" | "muse" => Ok("muse2api"),
        "flow2api" | "flow" => Ok("flow2api"),
        other => Err(format!("Dịch vụ không hợp lệ: {other}")),
    }
}

fn classify_level(stream: &str, line: &str) -> String {
    let lower = line.to_ascii_lowercase();
    if lower.contains("traceback")
        || lower.contains("exception")
        || lower.contains("error")
        || lower.contains("fatal")
        || lower.contains("panic")
        || lower.contains("failed")
        || lower.contains("critical")
    {
        "error".to_string()
    } else if lower.contains("warn") || lower.contains("deprecated") {
        "warn".to_string()
    } else if stream == "system" {
        "system".to_string()
    } else {
        "info".to_string()
    }
}

fn now_hms() -> String {
    Local::now().format("%H:%M:%S").to_string()
}

fn configure_no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

fn kill_process_tree(pid: u32) {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/T", "/PID", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        configure_no_window(&mut cmd);
        let _ = cmd.status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill")
            .args(["-9", &pid.to_string()])
            .status();
    }
}

fn find_workspace_root() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.clone());
        if let Some(p) = cwd.parent() {
            candidates.push(p.to_path_buf());
            if let Some(p2) = p.parent() {
                candidates.push(p2.to_path_buf());
                if let Some(p3) = p2.parent() {
                    candidates.push(p3.to_path_buf());
                }
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent().map(Path::to_path_buf);
        for _ in 0..6 {
            if let Some(dir) = cur {
                candidates.push(dir.clone());
                cur = dir.parent().map(Path::to_path_buf);
            } else {
                break;
            }
        }
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join(".."),
    );

    for p in candidates {
        if p.join("services").join("muse2api").is_dir()
            || p.join("services").join("flow2api").is_dir()
        {
            return Some(p.canonicalize().unwrap_or(p));
        }
    }
    None
}

fn find_bridge_server_bin(root: &Path) -> Option<PathBuf> {
    let bin_name = if cfg!(windows) {
        "muse-bridge-server.exe"
    } else {
        "muse-bridge-server"
    };

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(bin_name));
        }
    }
    candidates.push(root.join("target").join("release").join(bin_name));
    candidates.push(root.join("target").join("debug").join(bin_name));

    let mut existing: Vec<(PathBuf, std::time::SystemTime)> = candidates
        .into_iter()
        .filter(|p| p.is_file())
        .map(|p| {
            let mtime = std::fs::metadata(&p)
                .and_then(|m| m.modified())
                .unwrap_or(std::time::UNIX_EPOCH);
            (p, mtime)
        })
        .collect();

    existing.sort_by(|a, b| b.1.cmp(&a.1));
    existing.into_iter().next().map(|(p, _)| p)
}

fn find_existing_venv_python(service_dir: &Path) -> Option<PathBuf> {
    let rels: &[&[&str]] = if cfg!(windows) {
        &[
            &[".venv", "Scripts", "python.exe"],
            &["venv", "Scripts", "python.exe"],
        ]
    } else {
        &[&[".venv", "bin", "python"], &["venv", "bin", "python"]]
    };

    for parts in rels {
        let mut p = service_dir.to_path_buf();
        for part in *parts {
            p.push(part);
        }
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

impl LocalServicesManager {
    pub fn push_log(&self, service_id: &'static str, stream: &str, line: String) {
        let trimmed = line.trim_end_matches(&['\r', '\n'][..]).to_string();
        if trimmed.is_empty() {
            return;
        }
        let entry = ServiceLogEntry {
            ts: now_hms(),
            level: classify_level(stream, &trimmed),
            stream: stream.to_string(),
            line: trimmed,
        };
        if let Ok(mut map) = self.services.lock() {
            if let Some(svc) = map.get_mut(service_id) {
                if svc.logs.len() >= MAX_LOG_LINES {
                    svc.logs.pop_front();
                }
                svc.logs.push_back(entry.clone());
            }
        }
        if let Some(app) = self.app.get() {
            let _ = app.emit(
                "service:log",
                json!({
                    "service": service_id,
                    "entry": entry,
                }),
            );
        }
    }

    fn emit_status(&self, info: &ServiceStatusInfo) {
        if let Some(app) = self.app.get() {
            let _ = app.emit("service:status", info);
        }
    }

    fn set_status(
        &self,
        service_id: &'static str,
        status: &str,
        pid: Option<u32>,
        message: impl Into<String>,
    ) {
        let snapshot = if let Ok(mut map) = self.services.lock() {
            if let Some(svc) = map.get_mut(service_id) {
                svc.status = status.to_string();
                svc.pid = pid;
                svc.message = message.into();
                Some(svc.snapshot())
            } else {
                None
            }
        } else {
            None
        };
        if let Some(info) = snapshot {
            self.emit_status(&info);
        }
    }

    pub fn get_all_statuses(&self) -> Vec<ServiceStatusInfo> {
        let Ok(map) = self.services.lock() else {
            return Vec::new();
        };
        SERVICE_IDS
            .iter()
            .filter_map(|id| map.get(id).map(ServiceRuntime::snapshot))
            .collect()
    }

    pub fn get_logs(&self, service: &str) -> Result<Vec<ServiceLogEntry>, String> {
        let sid = canonical_service_id(service)?;
        let map = self.services.lock().map_err(|e| e.to_string())?;
        Ok(map
            .get(sid)
            .map(|s| s.logs.iter().cloned().collect())
            .unwrap_or_default())
    }

    pub fn clear_logs(&self, service: &str) -> Result<(), String> {
        let sid = canonical_service_id(service)?;
        let snapshot = {
            let mut map = self.services.lock().map_err(|e| e.to_string())?;
            if let Some(svc) = map.get_mut(sid) {
                svc.logs.clear();
                Some(svc.snapshot())
            } else {
                None
            }
        };
        if let Some(info) = snapshot {
            self.emit_status(&info);
        }
        Ok(())
    }

    #[allow(dead_code)]
    pub fn is_running_or_starting(&self, service_id: &'static str) -> bool {
        self.services
            .lock()
            .ok()
            .and_then(|m| {
                m.get(service_id)
                    .map(|s| s.status == "running" || s.status == "starting")
            })
            .unwrap_or(false)
    }

    fn current_settings(&self) -> DesktopSettings {
        self.app
            .get()
            .and_then(|app| load_settings(app).ok())
            .unwrap_or_default()
    }

    fn run_setup_command(
        self: &Arc<Self>,
        service_id: &'static str,
        program: &Path,
        args: &[&str],
        cwd: &Path,
    ) -> Result<(), String> {
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(cwd)
            .env("PYTHONUNBUFFERED", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        configure_no_window(&mut cmd);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Không chạy được lệnh {:?}: {e}", program))?;

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let mgr_out = Arc::clone(self);
        let mgr_err = Arc::clone(self);

        let t_out = std::thread::spawn(move || {
            if let Some(out) = stdout {
                let mut reader = BufReader::new(out);
                let mut buf = Vec::new();
                while let Ok(n) = reader.read_until(b'\n', &mut buf) {
                    if n == 0 {
                        break;
                    }
                    let line = String::from_utf8_lossy(&buf).to_string();
                    mgr_out.push_log(service_id, "stdout", line);
                    buf.clear();
                }
            }
        });
        let t_err = std::thread::spawn(move || {
            if let Some(err) = stderr {
                let mut reader = BufReader::new(err);
                let mut buf = Vec::new();
                while let Ok(n) = reader.read_until(b'\n', &mut buf) {
                    if n == 0 {
                        break;
                    }
                    let line = String::from_utf8_lossy(&buf).to_string();
                    mgr_err.push_log(service_id, "stderr", line);
                    buf.clear();
                }
            }
        });

        let status = child
            .wait()
            .map_err(|e| format!("Lỗi chờ tiến trình cài đặt: {e}"))?;
        let _ = t_out.join();
        let _ = t_err.join();

        if status.success() {
            Ok(())
        } else {
            Err(format!("Lệnh cài đặt thoát với mã {:?}", status.code()))
        }
    }

    fn ensure_python_venv(
        self: &Arc<Self>,
        service_id: &'static str,
        service_dir: &Path,
    ) -> Result<PathBuf, String> {
        if let Some(py) = find_existing_venv_python(service_dir) {
            return Ok(py);
        }

        self.push_log(
            service_id,
            "system",
            format!(
                "Chưa thấy .venv trong {} — đang tự động tạo môi trường Python lần đầu...",
                service_dir.display()
            ),
        );
        self.set_status(
            service_id,
            "starting",
            None,
            "Đang tạo Python .venv lần đầu (chờ 1-2 phút)...",
        );

        self.run_setup_command(service_id, Path::new("python"), &["-m", "venv", ".venv"], service_dir)?;

        let py = find_existing_venv_python(service_dir)
            .ok_or_else(|| "Tạo .venv xong nhưng không tìm thấy python.exe".to_string())?;

        if service_dir.join("requirements.txt").is_file() {
            self.push_log(
                service_id,
                "system",
                "Đang cài đặt thư viện Python (pip install -r requirements.txt)...".to_string(),
            );
            self.set_status(
                service_id,
                "starting",
                None,
                "Đang cài thư viện Python (requirements.txt)...",
            );
            self.run_setup_command(
                service_id,
                &py,
                &["-m", "pip", "install", "-r", "requirements.txt"],
                service_dir,
            )?;
        }

        Ok(py)
    }

    pub fn start_service(self: &Arc<Self>, service: &str) -> Result<ServiceStatusInfo, String> {
        let sid = canonical_service_id(service)?;

        {
            let mut map = self.services.lock().map_err(|e| e.to_string())?;
            if let Some(svc) = map.get_mut(sid) {
                if svc.status == "running" || svc.status == "starting" {
                    return Ok(svc.snapshot());
                }
                svc.stop_requested = false;
                svc.status = "starting".to_string();
                svc.pid = None;
                svc.message = "Đang khởi động...".to_string();
                let snap = svc.snapshot();
                drop(map);
                self.emit_status(&snap);
            }
        }

        let mgr = Arc::clone(self);
        std::thread::spawn(move || {
            if let Err(err) = mgr.spawn_service_blocking(sid) {
                mgr.push_log(sid, "stderr", format!("[ERROR] {err}"));
                mgr.set_status(sid, "error", None, err);
            }
        });

        let map = self.services.lock().map_err(|e| e.to_string())?;
        Ok(map.get(sid).map(ServiceRuntime::snapshot).unwrap())
    }

    fn spawn_service_blocking(self: &Arc<Self>, sid: &'static str) -> Result<(), String> {
        let root = find_workspace_root()
            .ok_or_else(|| "Không tìm thấy thư mục gốc dự án MuseBridge (chứa services/)".to_string())?;
        let settings = self.current_settings();
        let local_data_dir = if settings.local_data_dir.trim().is_empty() {
            default_local_data_dir()
        } else {
            settings.local_data_dir.clone()
        };
        let local_m2a_key = if settings.local_muse2api_key.trim().is_empty() {
            default_local_muse2api_key()
        } else {
            settings.local_muse2api_key.clone()
        };
        let bridge_token = if settings.bridge_token.trim().is_empty() {
            default_local_bridge_token()
        } else {
            settings.bridge_token.clone()
        };

        let mut cmd = match sid {
            "bridge" => {
                let bin = find_bridge_server_bin(&root).ok_or_else(|| {
                    "Không tìm thấy muse-bridge-server.exe (hãy chạy `cargo build -p muse-bridge-server`)"
                        .to_string()
                })?;
                let data_path = PathBuf::from(&local_data_dir);
                let files_dir = data_path.join("files");
                let db_path = data_path.join("bridge.db");
                std::fs::create_dir_all(&files_dir)
                    .map_err(|e| format!("Không tạo được thư mục dữ liệu {}: {e}", files_dir.display()))?;

                self.push_log(
                    sid,
                    "system",
                    format!(
                        "Khởi chạy Bridge Server Local: {} | DB={} | Files={}",
                        bin.display(),
                        db_path.display(),
                        files_dir.display()
                    ),
                );

                let mut c = Command::new(&bin);
                c.current_dir(&root)
                    .env("HOST", "127.0.0.1")
                    .env("PORT", "8080")
                    .env("PUBLIC_BASE_URL", "http://127.0.0.1:8080")
                    .env("STORAGE_BACKEND", "local")
                    .env("DATABASE_PATH", db_path.to_string_lossy().to_string())
                    .env("LOCAL_STORAGE_DIR", files_dir.to_string_lossy().to_string())
                    .env("MUSE_BRIDGE_TOKEN", &bridge_token)
                    .env("EXECUTION_MODE", "muse2api")
                    .env("MUSE2API_URL", "http://127.0.0.1:18610")
                    .env("MUSE2API_KEY", &local_m2a_key)
                    .env("FLOW2API_URL", "local")
                    .env("RUST_LOG", "info,muse_bridge_server=info");
                c
            }
            "muse2api" => {
                let svc_dir = root.join("services").join("muse2api");
                if !svc_dir.join("app.py").is_file() {
                    return Err(format!("Không tìm thấy {}", svc_dir.join("app.py").display()));
                }
                let py = self.ensure_python_venv(sid, &svc_dir)?;
                self.push_log(
                    sid,
                    "system",
                    format!("Khởi chạy Muse2API Local (port 18610) bằng {}", py.display()),
                );
                let mut c = Command::new(&py);
                c.args(["-m", "uvicorn", "app:app", "--host", "127.0.0.1", "--port", "18610"])
                    .current_dir(&svc_dir)
                    .env("MUSE2API_HOST", "127.0.0.1")
                    .env("MUSE2API_PORT", "18610")
                    .env("MUSE2API_KEY", &local_m2a_key)
                    .env("PYTHONUNBUFFERED", "1")
                    .env("PYTHONIOENCODING", "utf-8");
                c
            }
            "flow2api" => {
                let svc_dir = root.join("services").join("flow2api");
                if !svc_dir.join("main.py").is_file() {
                    return Err(format!("Không tìm thấy {}", svc_dir.join("main.py").display()));
                }
                let py = self.ensure_python_venv(sid, &svc_dir)?;
                self.push_log(
                    sid,
                    "system",
                    format!("Khởi chạy Flow2API Local (port 8000) bằng {}", py.display()),
                );
                let mut c = Command::new(&py);
                c.arg("main.py")
                    .current_dir(&svc_dir)
                    .env("HOST", "127.0.0.1")
                    .env("PORT", "8000")
                    .env("PYTHONUNBUFFERED", "1")
                    .env("PYTHONIOENCODING", "utf-8");
                c
            }
            _ => return Err("Dịch vụ không hợp lệ".to_string()),
        };

        // Re-check if user stopped while venv was being set up
        if let Ok(map) = self.services.lock() {
            if map.get(sid).map(|s| s.stop_requested).unwrap_or(false) {
                self.set_status(sid, "stopped", None, "Đã hủy khởi động");
                return Ok(());
            }
        }

        cmd.stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        configure_no_window(&mut cmd);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Không spawn được tiến trình {sid}: {e}"))?;
        let pid = child.id();

        self.set_status(sid, "running", Some(pid), format!("Đang chạy (PID {pid})"));
        self.push_log(sid, "system", format!("Tiến trình đã khởi chạy (PID {pid})."));

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        if let Some(out) = stdout {
            let mgr_out = Arc::clone(self);
            std::thread::spawn(move || {
                let mut reader = BufReader::new(out);
                let mut buf = Vec::new();
                while let Ok(n) = reader.read_until(b'\n', &mut buf) {
                    if n == 0 {
                        break;
                    }
                    let line = String::from_utf8_lossy(&buf).to_string();
                    mgr_out.push_log(sid, "stdout", line);
                    buf.clear();
                }
            });
        }

        if let Some(err) = stderr {
            let mgr_err = Arc::clone(self);
            std::thread::spawn(move || {
                let mut reader = BufReader::new(err);
                let mut buf = Vec::new();
                while let Ok(n) = reader.read_until(b'\n', &mut buf) {
                    if n == 0 {
                        break;
                    }
                    let line = String::from_utf8_lossy(&buf).to_string();
                    mgr_err.push_log(sid, "stderr", line);
                    buf.clear();
                }
            });
        }

        // Wait for process exit in this background thread
        let exit_status = child.wait();
        let was_stopped = self
            .services
            .lock()
            .ok()
            .and_then(|m| m.get(sid).map(|s| s.stop_requested))
            .unwrap_or(false);

        // Only update status if this PID is still the active one
        let is_current_pid = self
            .services
            .lock()
            .ok()
            .and_then(|m| m.get(sid).map(|s| s.pid == Some(pid)))
            .unwrap_or(false);

        if is_current_pid {
            match exit_status {
                Ok(st) if was_stopped || st.success() => {
                    self.push_log(sid, "system", format!("Tiến trình đã dừng (PID {pid})."));
                    self.set_status(sid, "stopped", None, "Đã dừng");
                }
                Ok(st) => {
                    let msg = format!("Tiến trình dừng bất ngờ (mã thoát {:?})", st.code());
                    self.push_log(sid, "stderr", msg.clone());
                    self.set_status(sid, "error", None, msg);
                }
                Err(e) => {
                    let msg = format!("Lỗi theo dõi tiến trình: {e}");
                    self.push_log(sid, "stderr", msg.clone());
                    self.set_status(sid, "error", None, msg);
                }
            }
        }

        Ok(())
    }

    pub fn stop_service(&self, service: &str) -> Result<ServiceStatusInfo, String> {
        let sid = canonical_service_id(service)?;
        let pid_to_kill = {
            let mut map = self.services.lock().map_err(|e| e.to_string())?;
            if let Some(svc) = map.get_mut(sid) {
                svc.stop_requested = true;
                svc.pid
            } else {
                None
            }
        };

        if let Some(pid) = pid_to_kill {
            self.push_log(
                sid,
                "system",
                format!("Đang dừng tiến trình và toàn bộ tiến trình con (PID {pid})..."),
            );
            kill_process_tree(pid);
        }

        self.set_status(sid, "stopped", None, "Đã dừng");
        let map = self.services.lock().map_err(|e| e.to_string())?;
        Ok(map.get(sid).map(ServiceRuntime::snapshot).unwrap())
    }

    pub fn restart_service(self: &Arc<Self>, service: &str) -> Result<ServiceStatusInfo, String> {
        let _ = self.stop_service(service)?;
        std::thread::sleep(std::time::Duration::from_millis(450));
        self.start_service(service)
    }

    pub fn start_all(self: &Arc<Self>) -> Vec<ServiceStatusInfo> {
        // Start muse2api & flow2api first, then bridge
        let _ = self.start_service("muse2api");
        let _ = self.start_service("flow2api");
        let _ = self.start_service("bridge");
        self.get_all_statuses()
    }

    pub fn stop_all(&self) {
        for sid in SERVICE_IDS {
            let _ = self.stop_service(sid);
        }
    }
}
