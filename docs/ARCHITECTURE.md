# Architecture

The product is a file that builds itself. This document describes how it works now, and how it grows.

## The file

`metaforge.html` is the whole product at level 1. A single file, no build step, no server, no install. Open it in a browser.

It has four parts:

1. **The chat.** A state machine that walks you through the setup: how many people it should know about, their names, what each person would like help with. The script is the backbone, so the chat works with no download at all.
2. **The profiles.** One profile per person, built from the chat. Names and wants, shown as cards, carried into the command center.
3. **The roadmap.** The plan, built from the conversation. The file knows the end goal — your own capable assistant — and lays out the road to it: the profiles and the center marked Built, one phase per thing you asked for (first marked Next, the rest Queued, in the order they were asked), and the full command center at the end as the goal itself. The phases appear one by one so you watch the plan assemble, with a progress count (two of five built, the rest queued).
4. **The command center.** Once the profiles are confirmed, the file rebuilds its own page: the roadmap assembles, the chat moves inside as one panel, and the daily brief, profiles, and tools appear around it — with the tiles carrying the conversation (the brief tile names who asked for it, the tools tile lists what you asked for) instead of placeholders. The chat was the start; now it is one option inside the thing it built.

## The model

The chat understands free text through a small in-browser model, loaded on demand:

- **Model:** Qwen2.5-0.5B-Instruct, quantized, served through Transformers.js (ONNX Runtime Web).
- **WASM.** The default. Runs on any machine, including a potato. A few tokens a second, which is enough because the chat gives short answers.
- **WebGPU.** The same model file, the same code path, a different execution provider. When `navigator.gpu` reports WebGPU, the file uses it. Roughly five to ten times faster than WASM. No re-download, no new model.
- **Fallback.** If the model cannot load (offline, unsupported browser, no WebGPU and slow WASM), the script keeps working. The model is an enhancement, never a gate.

The model is chosen for the job, not for generality: it guides a build script. A 0.5B model is enough for that. Larger models are a later level, not a requirement.

## The levels

Each level is a capability, not a piece of hardware. The file you start with is the file that grows.

1. **Level 1 — It talks.** Chat + profiles + command-center skeleton, script only. Any PC, in the browser.
2. **Level 2 — It understands.** The small model loads in the browser and the file can actually chat — free text understood, not just accepted.
3. **Level 3 — It remembers.** Profiles, wants, and the road so far persist across sessions and shape what it says.
4. **Level 4 — It does things.** Breakout: tell it to do something and it does it. Briefs, reminders, the next phase on the roadmap.
5. **Level 5 — It reaches further.** A bigger model, anywhere you put it — a model server on a machine you own, or any OpenAI-compatible endpoint. The file is the front end.
6. **Level 6 — It works while you are away.** Scheduled briefs and reminders that fire on their own clock, without the browser open.
7. **Level 7 — It grows itself.** Every thing you ask for becomes part of it. The roadmap never ends; the file improves itself one request at a time.

### Pilot tabs: how Level 7 grows (Matt, 2026-12-28)

Self-building is not abstract. Every tool the harness tests gets a **pilot tab**:

- **Roadmap first.** Each tab opens with a short roadmap for that tool: what it is, why it is being tested, the production-intended install (never a demo/dev bundle — no making something into a demo version of itself), the proof steps, and the keep/stop decision at the end.
- **Pilot standard.** A pilot installs the production-intended version, measures idle cost, runs one real workload, and ends in an explicit keep/stop call. Nothing is left running by default; a pilot left alone is a failed pilot.
- **Pass = built in.** On a successful test the tool is actually built into its tab — usable there, wired to the harness, not a link out or a status card. The tab becomes the tool's home: roadmap history above, working tool inside.
- **Fail = recorded.** A failed or parked pilot keeps its tab with the verdict and evidence, so the harness remembers what it tried and why it stopped, instead of re-testing blind.
- Tabs accumulate into the harness's capability surface: the command center is the sum of every pilot that passed.

### Change notifications: the build-out made visible (Matt, 2026-12-28)

Every UI-related change the harness makes announces itself inside Metaforge:

- **Badge.** A red count badge, top right, showing unread changes.
- **Panel.** Clicking it drops a collapsible bar listing each notable change as a titled summary; new ones highlighted.
- **Navigate + highlight.** Clicking a change navigates to where it was made and visibly highlights/blinks the changed element, so the user sees exactly what the harness built for them.
- Changes are recorded as they happen (pilot tab added, theme applied, tool built in, panel created) — the notification list is the build-out history, not a changelog written after the fact.

A home PC running local models, a model router, a local chat page, and a phone app is one way to live at the higher levels — it is the proving ground this project was built on, used daily. But it is not the levels. The levels are what the companion can do, on whatever the person already has. The file is how anyone gets there from one click.

## The files it keeps

When Metaforge moves onto a PC it lives there, and the first thing it does is write its own files — its identity, what it knows, who it serves, its standing orders, and what it has done. Five files, in the repo root as the canonical templates and generated by the file from everything it knows:

- **`agent.md`** — who it is and how it works. Written first at move-in; updated when it gains a level or a capability. It needs to know who it is so it acts the same way every time and a fresh instance can pick up where it left off.
- **`memories.md`** — what it has learned that lasts. Written whenever something durable is learned: a fact about a person, a preference, a completed build, a decision. Not every chat line; only what should still be true next week. So it never has to re-ask.
- **`user.md`** — the people it serves. Written when a person is added, renamed, or their wants change. Their names, wants, and preferences are the operating context for everything else.
- **`rules.md`** — the standing orders it follows. Written the moment a rule is given ("rule: ..." or "remember: ..."), and updated the moment it changes. Rules bind every future action, including the ones the user is not watching.
- **`worklog.md`** — what it has done, in order. Appended on every completed build, every level-up, every significant action. Never rewritten, only appended. If it is not in the log, it did not happen.

How the files get written: the file hands the model everything it knows — the full state as JSON (people, roadmap, XP, chat history, worklog, rules) — and the model deduces what fits where, returning the five files. With no model connected, the file composes them straight from the state; the templates are the floor, the model only improves them. In a browser there is no disk to write to, so "writing" is a download: say "write my files" (or use the My files tile) and it downloads the five files plus the state JSON they were written from. On a PC, the resident host writes them to disk on the same triggers.

The move onto the PC is the bridge between level 5 and level 6: level 5 connects to a bigger model on a machine, but the file is still a browser page; level 6 works while you are away, and a browser tab cannot do that. Between them, Metaforge stops being a file you open and becomes a thing that lives on the machine — and writing its own five files is its first act there.

## Data

Profiles live in the page. Nothing is sent anywhere: no account, no telemetry, no cloud call. The model weights download once from the model host and are cached by the browser. At level 5 and above, the model runs on hardware you own.

## What is built, what is next

Built now (level 1, with level 2 and 4 in the file):

- Chat flow: how many people, names, wants, confirmation.
- Profiles: built from the chat, shown as cards, carried into the command center.
- Roadmap: built from the conversation, phases marked Built / Next / Queued, assembled one by one for you to watch, with a progress count toward the end goal.
- Command-center build-out: the chat becomes one panel; daily brief, profiles, and tools appear with the conversation in them, not placeholders.
- Model hook: Transformers.js + Qwen2.5-0.5B-Instruct, loaded on demand, WASM with WebGPU when available, script fallback when it cannot load.
- Open chat with the small model (level 2) and the breakout that lets it do things (level 4): free text that is not a command goes to the model as a real conversation, with the people it knows in the prompt.
- Remembering across sessions (level 3): state persists in the browser and restores on the next visit, with a "Welcome back" and the chat log intact.
- My files: agent.md, memories.md, user.md, rules.md, worklog.md — the five files Metaforge writes about itself, from the state it keeps. The model deduces what fits where when one is connected; the composers are the floor when there is not. "Write my files" (chat command or the My files tile) downloads them plus the state JSON. The canonical templates live in the repo root.
- Reaching further (level 5) and working while you are away (level 6): a bigger model anywhere you put it, and scheduled work on its own clock.

Next:

- Scheduled daily briefs (the brief panel builds a real brief from the profiles).
- Tools and plugins (each one the file adds becomes part of the stack).
- The move onto the PC: between level 5 and level 6, Metaforge stops being a file you open and becomes a thing that lives on the machine — and writes its five files to disk as its first act there.
