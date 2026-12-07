# Turbo

Every build, typecheck and test runs through Turborepo. The tasks are declared in `turbo.json` and the package scripts.

- Start work through the root scripts: `pnpm build`, `pnpm typecheck`, `pnpm test`. For one package, run `pnpm exec turbo run test --filter=<package>`. Never call `vitest`, `bun test`, `tsrs`, `oxlint` or `cargo test` directly to check a change: their results are not cached or shared, and turbo cannot see them.
- A task whose inputs did not change is replayed from the cache that all worktrees share. A replayed result counts as a run.
- Only what is affected: `pnpm exec turbo run typecheck test --affected` while working. It does not yet catch the tests that need the built binary after a Rust or harness change, so run the full `pnpm typecheck && pnpm test` before handing a change over.
- Forced, uncached runs (`TURBO_FORCE=true` or `--force`) only to prove a change to a task's inputs or outputs in `turbo.json`, or for a release verification.
- Concurrency: keep the scripts' setting. Never pass a higher `--concurrency`, and never start a second turbo run in the same worktree while one runs.
- A new recurring workflow becomes a turbo task with declared inputs, outputs and `dependsOn`, never a wrapper script.
- `pnpm e2e` and `pnpm verify` have their own runners until they move into the graph.

Status: in force.
