# Implementation order

The reference baseline is the Phase 13 commit. Phases 0–12 have implementations on main.
Verify their earlier checklists where the Phase 22 and 23 changes replace the original UI,
data model or behavior.

## Refocus audit

- The server stores each workspace in `workspaces/<slug>` and rebuilds the SQLite search
  index from it. There is no group tree. Keep existing IDs when moving workspaces to subjects
  so that review state, chats, sources and plugin records follow the migration.
- The desktop shell always reserves canvas space. The composer already handles attachments,
  models and send/stop. It needs action search, edit and resend, richer object previews and
  a focused chat view. Chat sessions already support listing, renaming and reopening.
- REST and MCP share the object store, which emits object changes over WebSocket. The store
  does not retain a user/agent operation log. Add it before expanding editors and AI change
  review so attribution, proposals and undo use the same history.
- Built-in editors cover selected item operations. Full editing and a general diagram editor
  need the style vocabulary, selections and shared operations. Plugin renderers also need a
  way to persist attributed edits.
- Review and Stats already exist as dedicated screens. In-chat learning modes need a way to
  launch a session and return a structured result to the conversation.

## Parallel work and dependencies

| Work | Scope | Starts after |
| --- | --- | --- |
| Managed HTTPS and installers | Phase 7/8 follow-up. Homeserver uses managed TLS with a private app port. Desktop setup handles certificate creation and platform trust. Test updates, restart and fresh install | Prioritize ahead of new learning modes. Public ACME requires a valid public name or address. Private LAN clients trust the local issuer once |
| Backups | Phase 21.3 snapshot engine, then CLI, Settings, daily and pre-update hooks, and restore verification | Snapshot engine is independent. Pre-migration hook lands before any data migration |
| Schema migrations | Phase 21.2 registry, legacy fixtures, atomic writeback and startup backup gate | Snapshot engine for integration. Pure migration functions can begin independently |
| Subject groups | Phase 23.1 structure, migration, server routes, sidebar, setup and terminology across REST/MCP/web | Backup and schema migration gate. Structure and sidebar contracts can be designed in parallel |
| Color and style | Phase 22.1–6 semantic palette, remove status dots, subject icon/color, style enums, agent guidance and renderer styles | Palette and style enums can start independently. Subject icon/color shares the subject migration |
| Chat and progress | Phase 23.2 chat layout, composer, rich previews and session features, plus Phase 22.7 progress and motion | Subject naming and session API contracts. Motion tokens can start independently |
| Shared operations | Phase 21.4 and 21.5 plus Phase 23.4 operation log, attribution, undo/redo, proposals, selections, context and MCP tools | Subject storage contract. Design operation format before editor writes and AI change review |
| Editors and diagrams | Phase 23.3 diagram schema/canvas, card/vocab, map, sheet, quiz, timeline and animation editors | Style and operation interfaces. Type-specific editor batches can then run concurrently |
| Sharing | Phase 14 archives, preview/import conflicts, expiring read-only links and optional offline study page, plus Phase 21.8 source opt-in | Stable subject and object contracts. Archive format and expiry tests can be drafted independently |
| Recall and understanding | Phases 15–16. Split deterministic cloze, error hunting, sorting, ordering and matrix work from mind-map recall, blurting and rubric-driven why chains | Mode contract for attempts, object editing, review, agent grading and gallery. Source and map dependencies only gate modes that use them |
| Application and language | Phases 17–18. Run scenario/teacher, solver/diagram labels, and language object work in separate batches | Same mode contract. Diagram labels need the diagram renderer, and dictation needs a tested speech fallback |
| Memory | Phase 19 workshop and memory palace | Workshop needs lapse history and a shared hint path. Palace can proceed independently once the mode contract is set |
| In-chat learning | Phase 23.5 launch and results protocol, then each learning mode and review session integration | Shared chat/canvas contracts. Use review/quiz as first integrations |
| Knowledge and daily mix | Phase 20 concept graph, deterministic planner, continuous session, learner profile and phone flow | Stable attempt events and results across modes. Start the concept schema and graph extraction earlier |
| Usage and reliability | Phase 21.1 cost, queue and provider routing, plus 21.11 local diagnostics and crash reports | Can start once agent and chat hook ownership is clear. Never send diagnostic data automatically |
| Localization and accessibility | Phase 21.7 English/German parity, independent content language, and 21.9 preferences and axe checks | Infrastructure can start in parallel. Finish coverage after refocus, including all new screens |
| Performance | Phase 21.6 fixture and benchmark harness, pagination, virtualization, indexing, budgets | Baseline and fixtures can start independently. Tune and rerun on the final shell and review paths |
| Community and MVP | Phase 21.10, 21.12 and 21.13 templates, release notes, roadmap, demo, naming checklist, dogfooding and MVP tracking | Docs and templates can start immediately. The maintainer owns name clearance and public release decisions |
| Gallery, mockups and regression | Phase 22.8–9, Phase 23.6, the shared rules for Phases 15–20 and the four follow-up audits in PROMPTS.md | Each new mode supplies its own gallery fixture. Regenerate shared mockups once layout and visual tokens stabilize. Run desktop/phone, both themes, reduced motion, token measurement and the defensive security audit before release |

Integrate each independently verified slice before branching further work from its API. The
shared requirements for Phases 15–20 are Zod validation, create/update MCP tools, renderer,
FSRS adapter where applicable, skills and gold examples, lint, at least two eval cases,
gallery entry and logged attempts. Track releases by the MVP in STATUS.md.
