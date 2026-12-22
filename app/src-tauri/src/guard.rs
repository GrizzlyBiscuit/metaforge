// Pure guard logic for the Metaforge shell — deliberately free of Tauri,
// reqwest, and every other dependency, so it can be compiled and tested
// standalone (`rustc --test guard.rs`) on a machine without the platform
// webview dev libraries, and so the security rules live in one auditable
// place. lib.rs wires these into commands; nothing here knows about the UI.

use std::fs;
use std::path::{Component, Path, PathBuf};

/// Extensions the shell will read or write inside the folder. Deliberately
/// narrow: the harness is plain text. Binaries, executables, and anything
/// else stay out of the bridge.
pub const ALLOWED_EXTENSIONS: [&str; 4] = ["md", "json", "html", "txt"];

/// Model endpoints the proxy may forward to (OpenAI-compatible surface).
/// Allowlisted so the proxy cannot be turned into a general-purpose fetcher.
pub const MODEL_ENDPOINTS: [&str; 3] = ["models", "chat/completions", "embeddings"];

/// Resolve `rel` inside `folder`, refusing anything that escapes it:
/// absolute paths, `..`, `.`, and symlinks pointing outside. Also enforces
/// the extension allowlist. This guard is the whole fs security model —
/// every read and write goes through it.
pub fn resolve_in_folder(folder: &Path, rel: &str) -> Result<PathBuf, String> {
    if rel.is_empty() || rel.contains('\0') {
        return Err(format!("invalid path: {rel:?}"));
    }
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return Err(format!("absolute paths are not allowed: {rel}"));
    }
    for component in rel_path.components() {
        match component {
            Component::Normal(_) => {}
            _ => return Err(format!("path escapes the touch-down folder: {rel}")),
        }
    }
    let ext_ok = rel_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| ALLOWED_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false);
    if !ext_ok {
        return Err(format!(
            "only {} files are exposed through the bridge: {rel}",
            ALLOWED_EXTENSIONS.join("/")
        ));
    }
    let root = folder
        .canonicalize()
        .map_err(|e| format!("touch-down folder is not readable: {e}"))?;
    let target = root.join(rel_path);
    // Existing target: canonicalize catches symlink escapes.
    // New target: canonicalize the parent, which must already exist.
    let check = if target.exists() {
        target.canonicalize()
    } else {
        match target.parent() {
            Some(parent) => parent
                .canonicalize()
                .map(|p| p.join(target.file_name().unwrap_or_default())),
            None => Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "no parent directory",
            )),
        }
    }
    .map_err(|e| format!("cannot resolve {rel}: {e}"))?;
    if !check.starts_with(&root) {
        return Err(format!("path escapes the touch-down folder: {rel}"));
    }
    Ok(target)
}

/// Normalize a requested model endpoint ("v1/models", "/models", "models")
/// and check it against the allowlist. Query strings, fragments, and
/// percent-escapes are refused outright rather than decoded — the seed
/// only ever sends the three literal endpoint names.
pub fn normalize_model_endpoint(raw: &str) -> Result<&'static str, String> {
    let trimmed = raw.trim();
    if trimmed.contains(['?', '#', '%', '\\']) || trimmed.contains("..") {
        return Err(format!(
            "model endpoint not allowed: {raw} (allowed: {})",
            MODEL_ENDPOINTS.join(", ")
        ));
    }
    let stripped = trimmed.trim_start_matches('/');
    let endpoint = stripped.strip_prefix("v1/").unwrap_or(stripped);
    MODEL_ENDPOINTS
        .iter()
        .copied()
        .find(|allowed| *allowed == endpoint)
        .ok_or_else(|| {
            format!(
                "model endpoint not allowed: {raw} (allowed: {})",
                MODEL_ENDPOINTS.join(", ")
            )
        })
}

/// Percent-decode a metaforge:// request path. Returns None on a malformed
/// escape, invalid UTF-8, or an embedded NUL — the caller answers 400 and
/// resolve_in_folder still has the final say on whatever decodes cleanly.
pub fn percent_decode(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = raw.get(i + 1..i + 3)?;
            let value = u8::from_str_radix(hex, 16).ok()?;
            if value == 0 {
                return None;
            }
            out.push(value);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

pub fn content_type_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" => "text/html; charset=utf-8",
        "md" | "txt" => "text/plain; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Read a file as UTF-8 text with a size cap, so a stray huge file in the
/// folder cannot OOM the shell when the seed asks for it.
pub fn read_text_capped(path: &Path, rel: &str, max_bytes: u64) -> Result<String, String> {
    let len = fs::metadata(path)
        .map(|m| m.len())
        .map_err(|e| format!("cannot read {rel}: {e}"))?;
    if len > max_bytes {
        return Err(format!(
            "{rel} is {len} bytes, over the {max_bytes}-byte bridge limit; refusing to load it into memory"
        ));
    }
    fs::read_to_string(path).map_err(|e| format!("cannot read {rel}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_folder() -> PathBuf {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir =
            std::env::temp_dir().join(format!("metaforge-guard-test-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("plugins/example")).unwrap();
        dir
    }

    #[test]
    fn resolves_plain_and_nested_allowed_files() {
        let root = temp_folder();
        fs::write(root.join("memories.md"), "hi").unwrap();
        assert!(resolve_in_folder(&root, "memories.md").is_ok());
        // New file whose parent exists (plugin panel) is fine.
        assert!(resolve_in_folder(&root, "plugins/example/panel.html").is_ok());
        // Extension check is case-insensitive.
        assert!(resolve_in_folder(&root, "NOTES.MD").is_ok());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_escapes_and_disallowed_extensions() {
        let root = temp_folder();
        for bad in [
            "../outside.md",
            "plugins/../../outside.md",
            "./memories.md",
            "/etc/passwd.md",
            "",
            "run.sh",
            "noextension",
            "archive.zip",
            "memories.md\0.txt",
        ] {
            assert!(
                resolve_in_folder(&root, bad).is_err(),
                "should refuse {bad:?}"
            );
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlink_escape_but_allows_internal_symlink() {
        let root = temp_folder();
        let outside = temp_folder();
        fs::write(outside.join("secret.md"), "secret").unwrap();
        std::os::unix::fs::symlink(outside.join("secret.md"), root.join("link.md")).unwrap();
        assert!(resolve_in_folder(&root, "link.md").is_err());
        fs::write(root.join("real.md"), "real").unwrap();
        std::os::unix::fs::symlink(root.join("real.md"), root.join("alias.md")).unwrap();
        assert!(resolve_in_folder(&root, "alias.md").is_ok());
        // New file under a symlinked-out directory is also refused.
        std::os::unix::fs::symlink(&outside, root.join("escape-dir")).unwrap();
        assert!(resolve_in_folder(&root, "escape-dir/new.md").is_err());
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn endpoint_allowlist() {
        assert_eq!(normalize_model_endpoint("models").unwrap(), "models");
        assert_eq!(normalize_model_endpoint("/v1/models").unwrap(), "models");
        assert_eq!(
            normalize_model_endpoint("chat/completions").unwrap(),
            "chat/completions"
        );
        assert_eq!(
            normalize_model_endpoint(" v1/embeddings ").unwrap(),
            "embeddings"
        );
        for bad in [
            "files",
            "models?x=1",
            "models#frag",
            "../models",
            "v1/../models",
            "%6dodels",
            "chat\\completions",
            "",
            "MODELS",
        ] {
            assert!(
                normalize_model_endpoint(bad).is_err(),
                "should refuse {bad:?}"
            );
        }
    }

    #[test]
    fn percent_decoding() {
        assert_eq!(percent_decode("agent.md").as_deref(), Some("agent.md"));
        assert_eq!(
            percent_decode("plugins/my%20plugin/panel.html").as_deref(),
            Some("plugins/my plugin/panel.html")
        );
        // Decodes cleanly here; resolve_in_folder refuses it downstream.
        assert_eq!(
            percent_decode("%2e%2e/agent.md").as_deref(),
            Some("../agent.md")
        );
        assert_eq!(percent_decode("%zz"), None);
        assert_eq!(percent_decode("%2"), None);
        assert_eq!(percent_decode("a%00b"), None);
        assert_eq!(percent_decode("%ff.md"), None);
    }

    #[test]
    fn decoded_traversal_still_refused_by_resolver() {
        let root = temp_folder();
        let decoded = percent_decode("%2e%2e%2fsecret.md").unwrap();
        assert!(resolve_in_folder(&root, &decoded).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn capped_read() {
        let root = temp_folder();
        fs::write(root.join("big.md"), "x".repeat(100)).unwrap();
        assert!(read_text_capped(&root.join("big.md"), "big.md", 50).is_err());
        assert_eq!(
            read_text_capped(&root.join("big.md"), "big.md", 200)
                .unwrap()
                .len(),
            100
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn content_types() {
        assert_eq!(
            content_type_for(Path::new("a.html")),
            "text/html; charset=utf-8"
        );
        assert_eq!(
            content_type_for(Path::new("a.JSON")),
            "application/json; charset=utf-8"
        );
        assert_eq!(
            content_type_for(Path::new("a.bin")),
            "application/octet-stream"
        );
    }
}
