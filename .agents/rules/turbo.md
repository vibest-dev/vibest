# Turbo

Builds, typechecks, lint and the TypeScript tests run through Turborepo. Their tasks are declared in `turbo.json` and the package scripts.

- Follow the [testing rules](testing.md) for scope. Use the workspace tasks rather than calling `vitest`, `bun test`, `tsrs` or `oxlint` directly: Turbo cannot cache or share direct runs.
- Go is in the graph through Turborepo's native Go support (`go.work`; packages `go` and `skills`): `go#lint` (`go vet`) and `go#test` (`go test`, which includes the gofmt check) run with `pnpm lint` and `pnpm test`, and `@vibest/cli#build` depends on `go#build`, so its key follows the Go sources through that task's hash.
- `pnpm lint` runs one `lint` task per workspace package; `pnpm typecheck` runs lint too. Every file Oxlint selects must belong to one workspace lint command and its cache key. The uncached E2E unit tests check this on `pnpm check`.
- A task whose inputs did not change is replayed from the cache that all worktrees on this machine share. A replayed result counts as a run.
- Run plain commands (no shell pipelines) so the exit status is preserved. `turbo --output-logs=errors-only` is available when quieter logs help.
- CI's jobs also share Turborepo's Remote Cache (Vercel) through `TURBO_TOKEN` and `TURBO_TEAM`, set in `.github/workflows/ci.yml` only on the jobs and steps that run turbo; without the token turbo uses its local cache only. `RUNNER_OS` and `RUNNER_ARCH` are in `globalEnv`, so a Linux and a macOS runner hash the same commit differently. CI takes Node and Bun at the versions in `mise.toml`, a global dependency, so bumping either changes every hash; Go's comes from `go.work`'s toolchain line.
- Forced, uncached runs (`TURBO_FORCE=true` or `--force`) only to prove a change to a task's inputs or outputs in `turbo.json`, or for a release verification.
- Concurrency is fixed at 2 in `turbo.json`. Never pass `--concurrency`, and never start a second turbo run in the same worktree while one runs. CI's workflows alone set `TURBO_CONCURRENCY: 100%`: a runner is a dedicated VM.
- The pre-push hook (`.githooks/pre-push`, enabled by `pnpm install`'s `prepare`) runs `gofmt -l go skills` (when `gofmt` is available, because `go#lint` runs `go vet` only and Go formatting is otherwise checked in `go#test`) and `turbo run format:check lint --affected` — no `build`, `typecheck` or `test`, which run on GitHub. `--affected` takes the packages changed since the merge base with `origin/main` (turbo's default `main` when that ref is missing) and their dependents. Naming `format:check` alongside `lint` ensures `//#format:check` (`oxfmt --check` of the whole repository; its default inputs are every file git does not ignore, so it replays from the cache until one changes) also runs when a push touches only root-owned files such as `packages/desktop/`. Every `lint` task except `go#lint` also depends on `//#format:check`. There is no pre-commit hook.
- `turbo watch` is not used.
- A new recurring workflow becomes a turbo task with declared inputs, outputs and `dependsOn`, never a wrapper script.
- `pnpm e2e` and [`pnpm verify`](../../tools/verify/README.md) have their own runners.

Status: in force.
