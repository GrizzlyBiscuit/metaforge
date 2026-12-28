// Metaforge Phase 5 — Tauri shell (desktop now, mobile-ready layout).
//
// INVARIANT: this app is a VIEW on the touch-down folder, never the state
// owner. The folder's plain files (agent.md, memories.md, user.md,
// rules.md, worklog.md, metaforge-state.json, plugins/) are the truth.
// Delete this app and nothing is lost; point it at a different folder and
// it shows that Metaforge instead. The only datum the shell itself keeps
// is a one-line pointer file naming the last folder opened (see
// `remember_folder`) — a bookmark, not state. Delete it and the shell
// simply asks again.
//
// What the shell adds over opening metaforge.html in a browser:
//   1. A native folder picker (no File System Access API needed, so this
//      works in WebKitGTK / WKWebView / WebView2 alike).
//   2. Guarded read/write of the folder's files for the seed, via the
//      `window.__METAFORGE_TAURI__` bridge the bootstrap page injects.
//   3. A model proxy command, so the seed can reach any OpenAI-compatible
//      local model server same-origin — no CORS wall, no per-server
//      origin loosening. This is the native twin of `metaforge serve`.
//   4. A read-only `metaforge://` protocol that serves files out of the
//      touch-down folder (metaforge.html included) to the webview.

mod guard;

use guard::{
    content_type_for, normalize_model_endpoint, percent_decode, read_text_capped, resolve_in_folder,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// Bridge read cap: metaforge.html is ~300 KB and memory files are prose;
/// anything past this is not harness text and must not OOM the shell.
const MAX_BRIDGE_READ_BYTES: u64 = 16 * 1024 * 1024;
/// Model-proxy response cap, same reasoning (a completion is kilobytes).
const MAX_PROXY_RESPONSE_BYTES: usize = 16 * 1024 * 1024;

/// The touch-down files, mirroring TOUCHDOWN_FILES in metaforge.html.
const TOUCHDOWN_FILES: [&str; 6] = [
    "agent.md",
    "memories.md",
    "user.md",
    "rules.md",
    "worklog.md",
    "metaforge-state.json",
];

#[derive(Default)]
struct AppState {
    /// The currently open touch-down folder. In-memory only; the pointer
    /// file on disk merely remembers where to look next launch.
    folder: Mutex<Option<PathBuf>>,
}

#[derive(Serialize)]
struct FileStatus {
    name: String,
    exists: bool,
    bytes: u64,
}

#[derive(Serialize)]
struct FolderInfo {
    path: String,
    /// metaforge.html present in the folder (touch-down writes it there).
    has_app: bool,
    files: Vec<FileStatus>,
    plugin_count: usize,
}

fn folder_info(folder: &Path) -> FolderInfo {
    let files = TOUCHDOWN_FILES
        .iter()
        .map(|name| {
            let p = folder.join(name);
            let bytes = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            FileStatus {
                name: (*name).to_string(),
                exists: p.is_file(),
                bytes,
            }
        })
        .collect();
    let plugin_count = fs::read_dir(folder.join("plugins"))
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .filter(|e| e.path().is_dir())
                .count()
        })
        .unwrap_or(0);
    FolderInfo {
        path: folder.display().to_string(),
        has_app: folder.join("metaforge.html").is_file(),
        files,
        plugin_count,
    }
}

fn current_folder(state: &State<'_, AppState>) -> Result<PathBuf, String> {
    state
        .folder
        .lock()
        .map_err(|_| "folder state is poisoned".to_string())?
        .clone()
        .ok_or_else(|| "no touch-down folder is open yet".to_string())
}

/// The pointer file: one line, the last folder opened. A bookmark so the
/// shell reopens where you left off — never Metaforge state.
fn pointer_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("folder-pointer.txt"))
}

fn remember_folder(app: &AppHandle, folder: &Path) {
    if let Some(pointer) = pointer_path(app) {
        if let Some(parent) = pointer.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(&pointer, folder.display().to_string());
    }
}

fn set_folder(
    app: &AppHandle,
    state: &State<'_, AppState>,
    folder: PathBuf,
) -> Result<FolderInfo, String> {
    if !folder.is_dir() {
        return Err(format!("not a folder: {}", folder.display()));
    }
    let info = folder_info(&folder);
    remember_folder(app, &folder);
    *state
        .folder
        .lock()
        .map_err(|_| "folder state is poisoned".to_string())? = Some(folder);
    Ok(info)
}

// ---------------------------------------------------------------- commands

/// Native picker for the touch-down folder. Returns null if cancelled.
#[tauri::command]
async fn pick_touchdown_folder(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<FolderInfo>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Open your Metaforge touch-down folder")
        .blocking_pick_folder();
    match picked.and_then(|p| p.as_path().map(|path| path.to_path_buf())) {
        Some(folder) => Ok(Some(set_folder(&app, &state, folder)?)),
        None => Ok(None),
    }
}

/// Open a known folder by path (recent-folder UI, tests, deep links).
#[tauri::command]
fn open_touchdown_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<FolderInfo, String> {
    set_folder(&app, &state, PathBuf::from(path))
}

/// The folder currently open, if any (restored from the pointer file,
/// METAFORGE_HOME, or a CLI argument at startup).
#[tauri::command]
fn get_touchdown_folder(state: State<'_, AppState>) -> Option<FolderInfo> {
    state
        .folder
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
        .map(|folder| folder_info(&folder))
}

/// Read one file out of the touch-down folder, e.g. "memories.md" or
/// "plugins/example/metaforge.json". Path-guarded; see resolve_in_folder.
#[tauri::command]
fn read_touchdown_file(state: State<'_, AppState>, rel_path: String) -> Result<String, String> {
    let folder = current_folder(&state)?;
    let target = resolve_in_folder(&folder, &rel_path)?;
    read_text_capped(&target, &rel_path, MAX_BRIDGE_READ_BYTES)
}

/// Write one file into the touch-down folder, atomically (temp file +
/// rename in the same directory) so a crash mid-write never truncates a
/// memory file. Parent directories must already exist — the shell does
/// not invent folder structure; touch-down and plugin installs do that.
#[tauri::command]
fn write_touchdown_file(
    state: State<'_, AppState>,
    rel_path: String,
    contents: String,
) -> Result<(), String> {
    let folder = current_folder(&state)?;
    let target = resolve_in_folder(&folder, &rel_path)?;
    let parent = target
        .parent()
        .ok_or_else(|| format!("no parent directory for {rel_path}"))?;
    // Unique temp name per write: two overlapping writes to the same file
    // (seed autosave + plugin) must not share — and clobber — one temp.
    static WRITE_COUNTER: AtomicU64 = AtomicU64::new(0);
    let tmp = parent.join(format!(
        ".{}.{}-{}.tmp",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("metaforge"),
        std::process::id(),
        WRITE_COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    let write_tmp = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(contents.as_bytes())?;
        file.sync_all()
    })();
    if let Err(e) = write_tmp {
        let _ = fs::remove_file(&tmp);
        return Err(format!("cannot write {rel_path}: {e}"));
    }
    if let Err(e) = fs::rename(&tmp, &target) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("cannot finish writing {rel_path}: {e}"));
    }
    Ok(())
}

/// List the harness files: the touch-down set, metaforge.html, and each
/// plugin's manifest/panel. Shallow and explicit — no recursive walk of
/// whatever else the user keeps in that folder.
#[tauri::command]
fn list_touchdown_files(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let folder = current_folder(&state)?;
    let mut out: Vec<String> = Vec::new();
    for name in TOUCHDOWN_FILES.iter().chain(["metaforge.html"].iter()) {
        if folder.join(name).is_file() {
            out.push((*name).to_string());
        }
    }
    if let Ok(entries) = fs::read_dir(folder.join("plugins")) {
        let mut plugin_dirs: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.is_dir())
            .collect();
        plugin_dirs.sort();
        for dir in plugin_dirs {
            if let Some(name) = dir.file_name().and_then(|n| n.to_str()) {
                for leaf in ["metaforge.json", "panel.html"] {
                    if dir.join(leaf).is_file() {
                        out.push(format!("plugins/{name}/{leaf}"));
                    }
                }
            }
        }
    }
    Ok(out)
}

// ------------------------------------------------------------- model proxy

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelProxyRequest {
    /// OpenAI-compatible base URL the USER configured, e.g.
    /// "http://127.0.0.1:11434/v1" (Ollama), "http://127.0.0.1:1234/v1"
    /// (LM Studio), or any hosted endpoint. Never hard-coded here.
    base_url: String,
    /// Endpoint under the base: "models", "chat/completions", or
    /// "embeddings" (an optional "v1/" prefix is stripped). Allowlisted
    /// so the proxy cannot be turned into a general-purpose fetcher.
    path: String,
    /// JSON body for POST endpoints; omit for GET /models.
    #[serde(default)]
    body: Option<serde_json::Value>,
    /// The user's own key, passed through as a Bearer token for this one
    /// request. Never stored, never logged by the shell.
    #[serde(default)]
    api_key: Option<String>,
}

#[derive(Serialize)]
struct ModelProxyResponse {
    status: u16,
    /// Raw response body; the seed parses it, so provider error shapes
    /// reach the UI unaltered instead of being flattened here.
    body: String,
}

#[tauri::command]
async fn model_proxy(request: ModelProxyRequest) -> Result<ModelProxyResponse, String> {
    let base = reqwest::Url::parse(request.base_url.trim())
        .map_err(|e| format!("invalid model base URL: {e}"))?;
    if !matches!(base.scheme(), "http" | "https") {
        return Err("model base URL must be http or https".to_string());
    }
    if !base.username().is_empty() || base.password().is_some() {
        return Err("model base URL must not embed credentials; use the api_key field".to_string());
    }
    if base.query().is_some() || base.fragment().is_some() {
        return Err("model base URL must not carry a query string or fragment".to_string());
    }
    let endpoint = normalize_model_endpoint(&request.path)?;
    let url = format!("{}/{}", base.as_str().trim_end_matches('/'), endpoint);

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .connect_timeout(Duration::from_secs(15))
        // A redirect would defeat the endpoint allowlist (and could carry
        // the request to a host the user never configured). The 3xx status
        // and body pass through to the seed like any other response.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("cannot build HTTP client: {e}"))?;
    let mut builder = match &request.body {
        Some(body) => client.post(&url).json(body),
        None => client.get(&url),
    };
    if let Some(key) = request.api_key.as_deref().filter(|k| !k.is_empty()) {
        builder = builder.bearer_auth(key);
    }
    let mut response = builder
        .send()
        .await
        .map_err(|e| format!("model server unreachable at {url}: {e}"))?;
    let status = response.status().as_u16();
    // Stream with a cap instead of text(): a misbehaving server must not
    // be able to OOM the shell with an unbounded body.
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("cannot read model response: {e}"))?
    {
        if bytes.len() + chunk.len() > MAX_PROXY_RESPONSE_BYTES {
            return Err(format!(
                "model response over the {MAX_PROXY_RESPONSE_BYTES}-byte proxy limit; refusing it"
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = String::from_utf8_lossy(&bytes).into_owned();
    Ok(ModelProxyResponse { status, body })
}

#[derive(Serialize)]
struct FutureAgiProbe {
    ok: bool,
    status: u16,
    body: String,
}

// Read-only probe for the Future AGI management API. The browser harness
// cannot read a cross-origin /health response (CORS is not open), so the
// native app asks the OS-side HTTP client instead. No credentials, no writes.
#[tauri::command]
async fn future_agi_health() -> Result<FutureAgiProbe, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| format!("cannot build HTTP client: {e}"))?;
    let response = client
        .get("http://127.0.0.1:8000/health")
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?;
    let status = response.status().as_u16();
    let body = response
        .text()
        .await
        .map_err(|e| format!("cannot read response: {e}"))?;
    let body = body.trim().to_string();
    Ok(FutureAgiProbe {
        ok: status == 200 && body.contains("Server is up"),
        status,
        body,
    })
}

// ------------------------------------------------- metaforge:// protocol

/// Read-only serving of touch-down folder files to the webview:
/// metaforge://localhost/metaforge.html, metaforge://localhost/agent.md,
/// metaforge://localhost/plugins/<name>/panel.html, ...
/// (On Windows Tauri maps this to http://metaforge.localhost/... .)
/// Same path guard as the fs commands; writes never go through here.
fn serve_folder_file(
    app: &AppHandle,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let head_only = request.method() == tauri::http::Method::HEAD;
    let respond = |status: u16, content_type: &str, body: Vec<u8>| {
        tauri::http::Response::builder()
            .status(status)
            .header(tauri::http::header::CONTENT_TYPE, content_type)
            // Folder files change under the shell (seed autosave, external
            // edits); a cached copy would silently serve stale memory.
            .header(tauri::http::header::CACHE_CONTROL, "no-store")
            .header("x-content-type-options", "nosniff")
            .body(if head_only { Vec::new() } else { body })
            .unwrap_or_else(|_| tauri::http::Response::new(Vec::new()))
    };
    if request.method() != tauri::http::Method::GET && !head_only {
        return respond(
            405,
            "text/plain; charset=utf-8",
            b"metaforge:// is read-only.".to_vec(),
        );
    }
    let state = app.state::<AppState>();
    let folder = match state.folder.lock().ok().and_then(|g| g.clone()) {
        Some(folder) => folder,
        None => {
            return respond(
                404,
                "text/plain; charset=utf-8",
                b"No touch-down folder is open yet.".to_vec(),
            )
        }
    };
    let raw_path = request.uri().path().trim_start_matches('/');
    let rel = if raw_path.is_empty() {
        "metaforge.html"
    } else {
        raw_path
    };
    // Full percent-decoding (plugin names with spaces etc.);
    // resolve_in_folder still has the final say on the decoded path.
    let decoded = match percent_decode(rel) {
        Some(decoded) => decoded,
        None => {
            return respond(
                400,
                "text/plain; charset=utf-8",
                b"Malformed path.".to_vec(),
            )
        }
    };
    match resolve_in_folder(&folder, &decoded) {
        Ok(target)
            if fs::metadata(&target).map(|m| m.len()).unwrap_or(0) > MAX_BRIDGE_READ_BYTES =>
        {
            respond(
                413,
                "text/plain; charset=utf-8",
                format!("Too large to serve through the shell: {decoded}").into_bytes(),
            )
        }
        Ok(target) => match fs::read(&target) {
            Ok(bytes) => respond(200, content_type_for(&target), bytes),
            Err(_) => respond(
                404,
                "text/plain; charset=utf-8",
                format!("Not in the touch-down folder: {decoded}").into_bytes(),
            ),
        },
        Err(reason) => respond(403, "text/plain; charset=utf-8", reason.into_bytes()),
    }
}

// --------------------------------------------------------------------- run

fn initial_folder(app: &AppHandle) -> Option<PathBuf> {
    // 1. Explicit CLI argument: metaforge-app /path/to/folder
    if let Some(arg) = std::env::args().nth(1) {
        let path = PathBuf::from(arg);
        if path.is_dir() {
            return Some(path);
        }
    }
    // 2. METAFORGE_HOME environment variable.
    if let Ok(home) = std::env::var("METAFORGE_HOME") {
        let path = PathBuf::from(home);
        if path.is_dir() {
            return Some(path);
        }
    }
    // 3. The pointer file from last launch.
    if let Some(pointer) = pointer_path(app) {
        if let Ok(text) = fs::read_to_string(&pointer) {
            let path = PathBuf::from(text.trim());
            if path.is_dir() {
                return Some(path);
            }
        }
    }
    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .register_uri_scheme_protocol("metaforge", |ctx, request| {
            serve_folder_file(ctx.app_handle(), &request)
        })
        .setup(|app| {
            if let Some(folder) = initial_folder(app.handle()) {
                let state = app.state::<AppState>();
                if let Ok(mut guard) = state.folder.lock() {
                    *guard = Some(folder);
                };
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            pick_touchdown_folder,
            open_touchdown_folder,
            get_touchdown_folder,
            read_touchdown_file,
            write_touchdown_file,
            list_touchdown_files,
            model_proxy,
            future_agi_health,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Metaforge");
}
