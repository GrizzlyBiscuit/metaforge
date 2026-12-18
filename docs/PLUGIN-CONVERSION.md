# Plugin conversion runbook

How a foreign plugin becomes a Metaforge plugin. Not emulation —
**conversion**: the AI driving the harness reads the original, extracts
its intent, and rewrites it native. The original code never runs.

## The gate before conversion: classification

Every candidate is classified first (Settings > Plugins in the seed):

- **Backend plugin** — runs inside the harness. Declares a contract
  (`metaforge.json`: type, entry, hooks, permissions, network,
  phone-home). With a contract there is no guessing; shape alone makes
  a candidate, never a certainty.
- **Separate install** — its own program or service (Docker, daemon
  units, CLI bin, MCP server, own listening port, desktop binaries).
  The harness never absorbs it; a skill calls it via CLI, API, or MCP.
- **Skill** — instructions only (`SKILL.md`, docs). Nothing runs.
- **Unclear** — not enough signal. Read by hand before anything joins.

Every ecosystem has its own contract (VS Code `contributes`, Obsidian /
Home Assistant / browser `manifest.json`, WordPress plugin header,
package.json `bin`, pyproject scripts). Detectors recognize those
shapes and normalize them into one internal form: type, entry, hooks,
permissions, network, runtime. One intake process for everything;
tiered runtimes, honestly:

- Skills, MCP, CLI/API callables — universal.
- JS backend plugins — sandboxed worker/iframe, contract permissions
  enforced at the message boundary.
- Python/native/PHP plugins — cannot run inside a browser file.
  Separate install, called by a skill. A native shell may host them
  later; the seed never pretends to.

Install is not enable. Ever.

## GUI plugins: surfaces and tokens, never DOM

Plugins declare surfaces; the harness owns rendering.

1. **Themes** — design tokens only (colors, radius, density, font).
   Any ecosystem's theme is a token map; translation is mechanical.
2. **Panels/widgets** — contract declares a slot
   (`panel: sidebar|center|settings`, `widget: tile`). The plugin
   renders in a sandboxed iframe in that slot, styled with harness
   tokens, talking to the harness by messages. Obsidian views, VS Code
   webviews, and Lovelace cards all map to this shape.
3. **Reshaping the harness** — layout presets as contract data (slots,
   order, sizes). The plugin proposes a shape; the harness applies it;
   the user reverts in one tap. A plugin never touches harness DOM.

Foreign GUI that cannot map: "look can't come, function can" — the
capability joins as a callable without its face.

## The conversion pipeline

1. **Read.** Source, contract, README. What does it show, what data
   does it touch, what actions does it offer, what permissions does it
   assume? Name the license here; proprietary stops the pipeline.
2. **Map.** Each foreign surface → harness slot, tokens, hooks. DOM
   mutations become declarations: "adds a sidebar panel showing X,
   button does Y" → panel slot + command. Anything with no harness
   equivalent is listed as dropped, not faked.
3. **Rewrite.** Generate the native plugin: `metaforge.json` contract
   plus sandboxed panel/hook code. AI-written code is new code and
   gets no trust discount.
4. **Review.** The human sees the intent diff — kept / dropped /
   changed — and the permissions requested, before enable. No silent
   conversions.
5. **Prove.** Sandbox run, rendered screenshot, every control
   exercised. A broken conversion is not shipped; a control that
   renders but does nothing is a failure.
6. **Pin provenance.** Original repo, commit, and license recorded in
   the converted plugin. It is a derivative: attribution follows the
   license, GPL obligations follow GPL code. Upstream updates re-run
   the pipeline and show the diff; they never auto-apply.

## Limits, stated plainly

- **Fidelity.** Simple and medium plugins convert clean. Deep host-API
  plugins (language servers, editor internals) lose pieces; the
  runbook reports dropped features instead of imitating them.
- **Safety.** Shape says nothing about phone-home or malice. The
  contract declares network and permissions; the sandbox enforces
  them; conversion does not launder trust.
- **Shims are a bridge, not the road.** Faking a foreign API inside
  the sandbox runs the original unmodified, but the shim surface
  grows forever. Conversion is the long-term shape; a shim is
  justified only for a popular ecosystem while conversions catch up.

## The one-door rule

Everything enters through the same gate — classify, normalize
contract, permissions review, pin, sandbox, enable — and runs at the
tier it safely can. Nothing is rejected for being foreign; nothing is
absorbed unsafely.
