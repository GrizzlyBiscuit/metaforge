# Harness Engineering into Metaforge — plan

Source: Soheib Kiani, "Harness Engineering Full Course: Build Better AI Systems" (YouTube jrsFtdbfPbc, 26:43, watched Jan 1 2027).
Thesis: same model, different score — harness is the product. Metaforge is a harness; this is its enforcement layer.

## Principles to adopt
1. AGENTS.md ten lines, not a manual. Short rules, everything else progressive disclosure via skills loaded on demand.
2. Could a script check this line? If yes, it is a hook/test, not prose. Prose rules fail; mechanisms refuse.
3. Error message is the instruction: every refusal tells agent exact fix, next tool, allowed path.
4. Not-finished gate: turn cannot end claiming done without evidence artifact (test output, live bytes, screenshot).
5. Walls deny/ask/allow per tool+scope, with walk-around tests (agent tries alternate path, must still refuse).
6. Sandbox covers X, not Y: document boundary, test escape attempts.
7. Architecture as test: import/layer rules as automated checks.
8. Multi-session work: durable state file, resume packet, no reliance on chat memory.
9. Planner/builder/tester split with cost bill visible per role.
10. Is any of this helping? Ablation: remove part, measure, keep only what earns tokens.
11. Test harness without a model: deterministic unit tests for hooks/gates/walls, planted-mistake suite (20 mistakes, first run score).

## Build phases
- P0 Audit current metaforge.html seed: list every prose rule, classify script-checkable vs judgment.
- P1 Hook engine in seed: pre-tool deny/ask/allow, post-tool evidence check, refusal messages with fix.
- P2 Not-finished gate + evidence ledger per task.
- P3 Skills progressive disclosure: index only in context, load body on trigger, token cost shown.
- P4 Planted-mistake suite: 20 known failures (demo claim, wattage, kill unidentified, batch drift...) harness must catch >=19.
- P5 Ablation + cost bill: per-role tokens, remove dead harness parts.
- P6 Edith proof: run suite on Edith instance, Legion Go new-user test.

## Gates
Each phase: wiring exercised, refusal proven live, JS fallback, no demo. Matt consult before P1 build.
