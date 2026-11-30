# Mnemo beta handoff

Checkpoint date: 2026-11-30. The beta is on `codex/beta-handoff`. This is a Git
checkpoint for the next agent. The stable npm workflow still publishes checked
commits from `main`.

## Resume

1. Start a clean worktree from `origin/codex/beta-handoff`. The original checkout may
   contain local Markdown drafts and launch assets. Leave those files in place.
2. Read the four files in AGENTS.md. Run `pnpm install --frozen-lockfile` and `pnpm check`.
3. Claim a slice in STATUS.md, branch from beta, and test it before integration. Send
   only the relevant paths, contract and tests to a subagent. Use a smaller model for
   simple work and start with fresh context.
4. Check the last npm release before pushing to `main`. The beta branch intentionally
   does not run the stable publish workflow. [Last stable workflow](https://github.com/leotrax3d/mnemo/actions/runs/46459902388)

## Verified beta changes

- **Phase 14, sharing.** Core objects and subjects support archive preview, import,
  export, collision handling, and explicit source/image consent. Read-only object
  links expire and can be revoked. Plugin archives use v2 data-only records and
  separate single-object endpoints for export, preview and duplicate/skip import.
  Exact active plugin version and capability-free schema preflight precede writes.
  Web controls for plugin archives, plugin replace, mixed archives and plugin share
  links are open. Entry points are `apps/server/src/archive-routes.ts` and
  `apps/server/src/plugin-archive-routes.ts`.
- **Phases 15–19, learning modes.** Progressive cloze, concept sorting, sentence
  builder and memory palace have isolated reference plugins. They store scores and
  item outcomes without raw answers. Phase 17.2 has a safe sampled arithmetic
  step checker. Plugin discovery in gallery, shared skills/evals, touch drag and
  integrating results into common stats are unfinished. Several modes specified
  in PROMPTS.md remain unimplemented.
- **Phase 20.2, daily mix.** The Review picker starts the exact ordered FSRS due
  plan with a configurable duration estimate and normal grading/streak. The API
  uses the subject and existing exam-plan priority. Knowledge graph inputs,
  cross-mode practice and per-concept retention recommendations are open.
- **Phase 21.5, AI changes.** Trusted internal MCP item removals queue for review.
  Object History shows identifiers and counts with explicit accept/reject. Accept
  checks the exact revision and writes an undoable operation. Full before/after
  diff, selected acceptance, other qualifying edits, configuration UI and an
  outcome delivered to the original agent are open. Native CLI clients cannot
  yet prove individual turns. Never infer that from the shared bearer token.
- **Phases 22 and 23.** Explicit mind-map hues are linted. Review cards use their
  subject hue. Desktop chat closes and opens the resizable canvas with draft and
  tabs preserved. Composer slash actions queue supported commands until Send.
  Extra motion, full editors, shared selection/context and advanced chat history
  remain open. **Phase 24** is specified and has not started.

## Next slices

1. Finish Phase 14 with plugin archive controls. Use the existing consent-gated
   endpoints and demonstrate installed/missing/incompatible plugin states. Keep
   plugin files, permissions and review history out of archives.
2. Extend agent proposals to replacements, high item counts and user-authored
   content. Reuse the revision-bound queue and journal. Start with one additional
   trusted mutation, provide a diff the user can verify, and test retries and
   stale updates before connecting more operations.
3. Connect the new learning modes to the gallery, shared skill/eval catalog and
   common practice flows. Add runnable integration tests for attempts and the
   daily mix before enabling more mode-specific UI.
4. Continue the unresolved prompts in `PROMPTS.md`. The working order is in
   [IMPLEMENTATION-ORDER.md](IMPLEMENTATION-ORDER.md). Phase 24 still depends on
   subject chat/co-learning and study-plan integration.

## Verification

`pnpm check` passed on the beta code with 740 tests. Focused Playwright runs
covered archives and share links, object history and proposals, daily mix,
review colors and chat slash actions on desktop and at 390 px.

## Environment notes

- Windows npm global installation regressions are gated by a clean Windows
  install and start of the packed release. Desktop defaults to managed HTTPS.
- Real macOS trust enrollment and a full Docker Compose homeserver launch were
  not verified on this machine. Native desktop packages, tray and updater are open.
- Maintainer naming, provider terms review and private vulnerability reports
  remain in STATUS.md under Needs you.
