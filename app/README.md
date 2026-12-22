# Metaforge app (Phase 5 — Tauri shell)

The native shell for Metaforge, per the build plan's Phase 5. Native UI +
native runtime is the end phase (Matt, Dec 18); the webview/seed face is
transitional, and this shell is the step that owns folder, router, watcher,
scheduler, plugins and background work.

**The one rule: this app is a view on the touch-down folder, never the state
owner.** The folder's plain files — `agent.md`, `memories.md`, `user.md`,
`rules.md`, `worklog.md`, `metaforge-state.json`, `plugins/` — are the truth,
exactly as the seed left them. Delete this app and nothing is lost. Point it
at a different folder and it shows that Metaforge instead. The only datum the
shell keeps for itself is a one-line pointer file (`folder-pointer.txt` in the
OS app-config dir) naming the last folder opened — a bookmark, not state.
Delete it and the shell just asks again.

## What it does

1. **Opens a touch-down folder** with a native picker (`pick_touchdown_folder`),
   or from a CLI argument, `METAFORGE_HOME`, or the pointer file at startup.
2. **Serves the folder's own `metaforge.html`** into the window. The bootstrap
   page (`src/index.html`) reads it through the guarded fs commands and loads
   it into a frame; the shell also registers a read-only `metaforge://`
   protocol (`metaforge://localhost/metaforge.html`, `.../agent.md`,
   `.../plugins/<name>/panel.html`) for anything that wants a real URL.
   If the folder has no `metaforge.html` yet, the shell says so and tells you
   to touch down first — it does not invent one.
3. **Guarded fs read/write** for the seed, exposed as
   `window.__METAFORGE_TAURI__` inside the frame:
   `folderInfo()`, `listFiles()`, `readFile(relPath)`,
   `writeFile(relPath, contents)`. Every path is resolved inside the open
   folder — absolute paths, `..`, and symlink escapes are refused — and only
   `.md` / `.json` / `.html` / `.txt` files cross the bridge. Writes are
   atomic (temp file + rename) so a crash never truncates a memory file.
   This replaces the browser's File System Access picker, which is
   Chromium-only; the shell works the same on WebKitGTK, WKWebView, WebView2.
4. **Model proxy** (`modelProxy({ baseUrl, path, body?, apiKey? })`): forwards
   to any OpenAI-compatible server the user configured — Ollama, LM Studio,
   llama.cpp, a hosted endpoint — so the seed talks same-origin with no CORS
   wall and no per-server origin loosening. This is the native twin of the
   CLI's `metaforge serve` proxy. Endpoints are allowlisted (`models`,
   `chat/completions`, `embeddings`); the shell stores neither the URL nor
   the key and never logs either. Provider responses (including error shapes)
   pass through unaltered as `{ status, body }`.

The seed consumes `__METAFORGE_TAURI__` (Dec 18): it polls for the late
injection, auto-connects the open folder through an adapter speaking the
File System Access handle shape, and write-all / read-state / external-edit
watch / folder-plugin scan run unchanged against the native folder —
exercised headless 14/14 with a mock bridge injected after load. Seed model
calls route through `modelProxy` when native (allowlisted endpoints, direct
fetch otherwise) — exercised headless 8/8. Still owed: the compile proof
below, on a machine with a Rust toolchain.

## Layout

```
app/
  package.json                 Tauri CLI only; no frontend bundler
  src/index.html               bootstrap shell (picker, frame, bridge injection)
  src-tauri/
    tauri.conf.json            window, bundle, frontendDist -> ../src
    Cargo.toml                 tauri 2 + dialog plugin + reqwest
    build.rs
    capabilities/default.json  core:default + dialog:default, main window only
    icons/icon.png             placeholder ember; regenerate before shipping
    src/main.rs                desktop shim -> metaforge_app_lib::run()
    src/lib.rs                 folder open, commands, model proxy, protocol
    src/guard.rs               pure path/endpoint/decode guards + unit tests
                               (no Tauri deps: `rustc --test src/guard.rs`
                               runs anywhere, webview libs or not)
```

## Build steps

Prerequisites (per Tauri v2): Rust stable (`rustup`), Node >= 18, and the
platform webview toolchain —

- **Linux:** `webkit2gtk-4.1`, `libayatana-appindicator3`, `librsvg2`, `patchelf`
  (package names vary by distro; see Tauri's prerequisites page).
- **macOS:** Xcode Command Line Tools.
- **Windows:** Microsoft C++ Build Tools + WebView2 (preinstalled on Win 11).

Then:

```sh
cd app
npm install
npm run dev     # tauri dev — opens the shell, pick your touch-down folder
npm run build   # tauri build — installers in src-tauri/target/release/bundle/
```

First run: click **Open touch-down folder…** and pick the folder Metaforge
touched down into. Or skip the picker:

```sh
METAFORGE_HOME=/path/to/metaforge-home npm run dev
# or, once built:  metaforge-app /path/to/metaforge-home
```

Before shipping a real build, replace the placeholder icon:
`npm run tauri icon path/to/logo.png` (generates the full icon set).

## Security notes / known scaffold limits

- `app.security.csp` is `null` in `tauri.conf.json`: the seed loads its tiny
  model and optional cloud endpoints from CDNs, and a wrong CSP breaks it
  silently. Tighten to an explicit allowlist once the bridge wiring lands and
  the seed's network surface is final.
- The model proxy will talk to whatever `baseUrl` the seed passes — that is
  the point (user-configured local servers) — but the endpoint allowlist,
  the no-credentials/no-query-in-URL rules, disabled redirects (a 3xx
  passes through to the seed instead of being followed past the allowlist),
  and a 16 MiB response cap keep it from becoming a general fetcher or an
  OOM vector. Bridge reads and `metaforge://` serves are capped the same
  way; the protocol is GET/HEAD-only with `no-store` + `nosniff`.
- Layout is the Tauri v2 mobile-ready split (`lib.rs` `run()` with
  `#[cfg_attr(mobile, tauri::mobile_entry_point)]`, thin `main.rs`,
  `[lib] metaforge_app_lib` in Cargo.toml) — desktop is the first compile
  target, phone reuses the same `run()` when its turn comes.
- **Status: scaffold, not yet compiled.** The guard logic is unit-tested
  standalone (`rustc --test src-tauri/src/guard.rs`, 8/8 on 2026-12-21:
  traversal/absolute/symlink escapes, endpoint allowlist, percent-decoding,
  capped reads) and everything parse-validates (rustfmt/JSON/TOML/JS), but
  the full shell still needs its first compile on a machine with the
  platform webview dev libraries (Linux: `webkit2gtk-4.1` et al. above) —
  `npm run dev` there is the compile proof, and small Tauri API fixups
  would not be surprising. Nothing here has been run against a live
  touch-down folder yet.
