use crate::config::app_data_dir;
use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Debug, Clone, Serialize)]
pub struct WakeAccountResult {
    pub sent: bool,
    pub needs_manual: bool,
    pub message: String,
}

const CHROME_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

fn window_label(account_id: &str) -> String {
    format!("muse_login_{account_id}")
}

/// Opens an isolated WebviewWindow per Muse account so the user can sign in once
/// via email/password or imported cookie, then read `muse-bootstrap.md` to set up polling.
/// NOTE: Must be called from an `async` Tauri command on Windows so WebView2 environment
/// creation does not deadlock the main UI thread (which causes a blank white window).
pub fn open_login_window(
    app: &AppHandle,
    account_id: &str,
    portal_url: &str,
    cookie_input: &str,
) -> Result<(), String> {
    let label = window_label(account_id);

    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let raw_url = portal_url.trim();
    let normalized_url = if raw_url.starts_with("http://") || raw_url.starts_with("https://") {
        raw_url.to_string()
    } else {
        format!("https://{raw_url}")
    };

    let parsed_url: tauri::Url = normalized_url
        .parse()
        .map_err(|e| format!("URL Muse không hợp lệ: {e}"))?;

    let profile_dir = app_data_dir(app)?.join("muse_profiles").join(account_id);
    std::fs::create_dir_all(&profile_dir).map_err(|e| e.to_string())?;

    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed_url))
        .title(format!("Muse Onboarding — {account_id}"))
        .inner_size(1160.0, 820.0)
        .user_agent(CHROME_UA)
        .data_directory(profile_dir);

    let trimmed_cookie = cookie_input.trim();
    if !trimmed_cookie.is_empty() {
        let init_js = build_cookie_injection_js(trimmed_cookie);
        builder = builder.initialization_script(&init_js);
    }

    builder
        .build()
        .map_err(|e| format!("Không mở được cửa sổ đăng nhập Muse: {e}"))?;

    Ok(())
}

/// Fills and optionally submits a message (such as the 1-line bootstrap instruction or token)
/// inside the open Muse onboarding WebviewWindow.
pub fn send_text_to_login_window(
    app: &AppHandle,
    account_id: &str,
    text: &str,
    auto_submit: bool,
) -> Result<(), String> {
    let label = window_label(account_id);
    let win = app
        .get_webview_window(&label)
        .ok_or_else(|| "Cửa sổ đăng nhập của tài khoản này chưa mở. Hãy bấm 'Mở Đăng Nhập' trước.".to_string())?;

    let serialized = serde_json::to_string(text).unwrap_or_else(|_| "\"\"".to_string());
    let js = format!(
        r#"(() => {{
            const text = {serialized};
            const selectors = ['textarea', '[contenteditable="true"][role="textbox"]', '[contenteditable="true"]', 'input[type="text"]'];
            let el = null;
            for (const s of selectors) {{
                const found = Array.from(document.querySelectorAll(s)).find(c => c.offsetParent !== null && !c.disabled);
                if (found) {{ el = found; break; }}
            }}
            if (!el) return;
            el.focus();
            if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {{
                const proto = Object.getPrototypeOf(el);
                const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
                if (setter) setter.call(el, text); else el.value = text;
                el.dispatchEvent(new Event('input', {{ bubbles: true }}));
                el.dispatchEvent(new Event('change', {{ bubbles: true }}));
            }} else {{
                document.execCommand('selectAll', false, null);
                document.execCommand('insertText', false, text);
                el.dispatchEvent(new InputEvent('input', {{ bubbles: true, data: text }}));
            }}
            if ({auto_submit}) {{
                setTimeout(() => {{
                    const btn = document.querySelector('button[type="submit"], button[aria-label*="Send" i], button[data-testid*="send" i]');
                    if (btn && !btn.disabled) btn.click();
                }}, 250);
            }}
        }})();"#,
        auto_submit = if auto_submit { "true" } else { "false" }
    );

    win.eval(&js)
        .map_err(|e| format!("Không gửi được lệnh vào cửa sổ Muse: {e}"))?;
    let _ = win.set_focus();
    Ok(())
}

pub fn close_login_window(app: &AppHandle, account_id: &str) -> Result<(), String> {
    let label = window_label(account_id);
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.close();
    }
    Ok(())
}

/// Silently opens a hidden WebviewWindow using the account's saved profile directory,
/// sends the wake/resume poll message to Muse, then closes the hidden window.
/// If the account has no saved Webview session on this machine (e.g. onboarded via external Chrome),
/// returns `needs_manual: true` so the UI offers a 1-click Copy button.
pub async fn wake_account_silently(
    app: &AppHandle,
    account_id: &str,
    portal_url: &str,
    cookie_input: &str,
    wake_message: &str,
) -> Result<WakeAccountResult, String> {
    let profile_dir = app_data_dir(app)?.join("muse_profiles").join(account_id);
    let has_saved_profile = profile_dir.exists()
        && std::fs::read_dir(&profile_dir)
            .map(|mut d| d.next().is_some())
            .unwrap_or(false);

    if !has_saved_profile && cookie_input.trim().is_empty() {
        return Ok(WakeAccountResult {
            sent: false,
            needs_manual: true,
            message: "Tài khoản này chưa có phiên Webview lưu trên app (có thể đăng nhập bằng Chrome ngoài). Hãy copy câu bật lại Poll dán vào chat Muse.".to_string(),
        });
    }

    let label = format!("muse_wake_{account_id}");
    if let Some(old) = app.get_webview_window(&label) {
        let _ = old.close();
    }

    let raw_url = portal_url.trim();
    let normalized_url = if raw_url.starts_with("http://") || raw_url.starts_with("https://") {
        raw_url.to_string()
    } else {
        format!("https://{raw_url}")
    };
    let parsed_url: tauri::Url = normalized_url
        .parse()
        .map_err(|e| format!("URL Muse không hợp lệ: {e}"))?;

    std::fs::create_dir_all(&profile_dir).map_err(|e| e.to_string())?;

    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed_url))
        .title(format!("Muse Wake — {account_id}"))
        .inner_size(1024.0, 720.0)
        .visible(false)
        .user_agent(CHROME_UA)
        .data_directory(profile_dir);

    if !cookie_input.trim().is_empty() {
        let init_js = build_cookie_injection_js(cookie_input.trim());
        builder = builder.initialization_script(&init_js);
    }

    let win = builder
        .build()
        .map_err(|e| format!("Không mở được Webview chạy ngầm: {e}"))?;

    // Wait for Muse SPA to finish loading before injecting wake message
    tokio::time::sleep(std::time::Duration::from_secs(5)).await;

    let serialized = serde_json::to_string(wake_message).unwrap_or_else(|_| "\"\"".to_string());
    let js = format!(
        r#"(() => {{
            const text = {serialized};
            const selectors = ['textarea', '[contenteditable="true"][role="textbox"]', '[contenteditable="true"]', 'input[type="text"]'];
            let el = null;
            for (const s of selectors) {{
                const found = Array.from(document.querySelectorAll(s)).find(c => c.offsetParent !== null && !c.disabled);
                if (found) {{ el = found; break; }}
            }}
            if (!el) return;
            el.focus();
            if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {{
                const proto = Object.getPrototypeOf(el);
                const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
                if (setter) setter.call(el, text); else el.value = text;
                el.dispatchEvent(new Event('input', {{ bubbles: true }}));
                el.dispatchEvent(new Event('change', {{ bubbles: true }}));
            }} else {{
                document.execCommand('selectAll', false, null);
                document.execCommand('insertText', false, text);
                el.dispatchEvent(new InputEvent('input', {{ bubbles: true, data: text }}));
            }}
            setTimeout(() => {{
                const btn = document.querySelector('button[type="submit"], button[aria-label*="Send" i], button[data-testid*="send" i]');
                if (btn && !btn.disabled) btn.click();
            }}, 300);
        }})();"#
    );

    let eval_ok = win.eval(&js).is_ok();
    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    let _ = win.close();

    Ok(WakeAccountResult {
        sent: eval_ok,
        needs_manual: !eval_ok,
        message: if eval_ok {
            "Đã gửi ngầm lệnh bật lại lịch Poll vào cửa sổ Muse!".to_string()
        } else {
            "Không gửi được lệnh ngầm — hãy dùng nút Copy dán vào chat Muse.".to_string()
        },
    })
}

fn build_cookie_injection_js(cookie_input: &str) -> String {
    // Supports either JSON array ([{name, value}]) or raw "k1=v1; k2=v2" header string.
    let pairs: Vec<(String, String)> = if cookie_input.starts_with('[') {
        serde_json::from_str::<Vec<serde_json::Value>>(cookie_input)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|v| {
                let name = v.get("name")?.as_str()?.to_string();
                let value = v.get("value")?.as_str()?.to_string();
                Some((name, value))
            })
            .collect()
    } else {
        cookie_input
            .split(';')
            .filter_map(|seg| {
                let (k, v) = seg.trim().split_once('=')?;
                Some((k.trim().to_string(), v.trim().to_string()))
            })
            .collect()
    };

    let json_pairs = serde_json::to_string(&pairs).unwrap_or_else(|_| "[]".to_string());
    format!(
        r#"(() => {{
            try {{
                if (!location.protocol.startsWith('http')) return;
                if (sessionStorage.getItem('__muse_cookie_applied')) return;
                const pairs = {json_pairs};
                if (!pairs.length) return;
                for (const [k, v] of pairs) {{
                    document.cookie = `${{k}}=${{v}}; path=/; SameSite=Lax`;
                }}
                sessionStorage.setItem('__muse_cookie_applied', '1');
                window.addEventListener('DOMContentLoaded', () => location.reload(), {{ once: true }});
            }} catch (_) {{}}
        }})();"#
    )
}
