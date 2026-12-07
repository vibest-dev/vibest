# Turbo

Builds, typechecks, lint and the TypeScript tests run through Turborepo. Their tasks are declared in `turbo.json` and the package scripts.

- Start work through the root scripts: `pnpm build`, `pnpm typecheck`, `pnpm test`. For one package, run `pnpm exec turbo run test --filter=<package>`. To check a change, do not call `vitest`, `bun test`, `tsrs` or `oxlint` directly: their results are not cached or shared, and turbo cannot see them.
- Still outside turbo at this commit: Rust, which is checked with `pnpm rust:test`, `pnpm rust:lint` and `pnpm rust:fmt`. It moves into the graph in its own change, and this rule is tightened in that change.
- `pnpm lint` runs one `lint` task per workspace package plus `//#lint:root` for the files no package holds; `pnpm typecheck` runs lint too.
- A task whose inputs did not change is replayed from the cache that all worktrees on this machine share. A replayed result counts as a run.
- CI shares a Turborepo Remote Cache between its runs (main and trusted pull requests read and write; every artifact is signed with `TURBO_REMOTE_CACHE_SIGNATURE_KEY`). It is configured only through the repository secrets `TURBO_TOKEN`, `TURBO_API` (empty for Vercel) and `TURBO_REMOTE_CACHE_SIGNATURE_KEY` and the variable `TURBO_TEAM`; without them turbo uses its local cache only. Local work never sets these.
- Work affected-only: `pnpm exec turbo run typecheck test --affected`. It does not yet catch the tests that need the built binary after a Rust or harness change, so run the full `pnpm typecheck && pnpm test` before handing a change over.
- Forced, uncached runs (`TURBO_FORCE=true` or `--force`) only to prove a change to a task's inputs or outputs in `turbo.json`, or for a release verification.
- Concurrency is fixed at 2 in `turbo.json`. Never pass `--concurrency`, and never start a second turbo run in the same worktree while one runs.
- `turbo watch` is not used.
- A new recurring workflow becomes a turbo task with declared inputs, outputs and `dependsOn`, never a wrapper script.
- `pnpm e2e` and `pnpm verify` have their own runners until they move into the graph.

Status: in force.
