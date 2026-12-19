# Metaforge app (Phase 5 — Tauri shell)

The native shell for Metaforge, per the build plan's Phase 5 (trigger-based
optional branch: build it when a native window earns its keep over a browser
tab — away-work, tray presence, OS integration).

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

The seed does not consume `__METAFORGE_TAURI__` yet — wiring it to prefer the
bridge over the folder picker / direct fetch is the follow-up seed patch.
Until then the shell is a native window on the same file you already use.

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
    src/main.rs                folder open, fs guard, model proxy, protocol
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
  the point (user-configured local servers) — but the endpoint allowlist and
  the no-credentials-in-URL rule keep it from becoming a general fetcher.
- Desktop-only: `main.rs` holds everything. A mobile target would split
  `run()` into `src/lib.rs` per the Tauri v2 template.
- **Status: scaffold, not yet compiled.** It was written and parse-validated
  (JSON/TOML/JS) on a machine without a Rust toolchain; the first
  `npm run dev` on a tooled machine is the compile proof, and small Tauri
  API fixups there would not be surprising. Nothing here has been run
  against a live touch-down folder yet.
