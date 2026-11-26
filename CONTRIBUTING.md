# Contributing to Mnemo

Thanks for your interest! Mnemo is pre-alpha, so expect things to move quickly.

## Ground rules

- Read [`CLAUDE.md`](CLAUDE.md) for the project principles and [`docs/DESIGN.md`](docs/DESIGN.md) before touching any UI. Check [`docs/STATUS.md`](docs/STATUS.md) to see what is in progress.
- **Local-first, no telemetry.** Never add analytics, remote fonts, or calls to project-owned servers.
- **UI:** shadcn/ui components (added via the shadcn CLI) and lucide-react icons only. All UI strings go through `t()` in `apps/web/src/i18n`.
- **TypeScript strict**, no `any`. Validate every external input with Zod.
- Don't add a dependency without stating why in the commit message.

## Setup

```bash
pnpm install
pnpm dev
```

## Before you open a PR

The definition of done for every change:

- `pnpm check` passes (typecheck, ESLint, Prettier, Vitest).
- New logic has tests. UI changes keep `pnpm e2e` green.
- UI has empty, loading, error and filled states and works at 390 px width, in light and dark mode.
- `docs/STATUS.md` is updated.

Keep PRs small and use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:` ...).

## Reporting security issues

Please don't open a public issue for security problems. Use GitHub's private vulnerability reporting on the repository instead.
