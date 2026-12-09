# Turbo

Builds, typechecks, lint and the TypeScript tests run through Turborepo. Their tasks are declared in `turbo.json` and the package scripts.

- Start work through the root scripts: `pnpm build`, `pnpm typecheck`, `pnpm test`. For one package, run `pnpm exec turbo run test --filter=<package>`. To check a change, do not call `vitest`, `bun test`, `tsrs` or `oxlint` directly: their results are not cached or shared, and turbo cannot see them.
- Go is in the graph through Turborepo's native Go support (`go.work`; packages `go` and `skills`): `go#lint` (`go vet`) and `go#test` (`go test`, which includes the gofmt check) run with `pnpm lint` and `pnpm test`, and `@vibest/cli#build` depends on `go#build`, so its key follows the Go sources through that task's hash.
- `pnpm lint` runs one `lint` task per workspace package plus `//#lint:root` for the files no package holds; `pnpm typecheck` runs lint too.
- A task whose inputs did not change is replayed from the cache that all worktrees on this machine share. A replayed result counts as a run.
- CI's jobs also share Turborepo's Remote Cache (Vercel) through `TURBO_TOKEN` and `TURBO_TEAM`, set in `.github/workflows/ci.yml` only on the jobs and steps that run turbo; without the token turbo uses its local cache only. `RUNNER_OS` and `RUNNER_ARCH` are in `globalEnv`, so a Linux and a macOS runner hash the same commit differently. CI takes Node and Bun at the versions in `mise.toml`, a global dependency, so bumping either changes every hash; Go's comes from `go.work`'s toolchain line.
- Work affected-only: `pnpm exec turbo run typecheck test --affected`. It does not yet catch the tests that need the built binary after a Go or harness change, so run the full `pnpm typecheck && pnpm test` before handing a change over.
- Forced, uncached runs (`TURBO_FORCE=true` or `--force`) only to prove a change to a task's inputs or outputs in `turbo.json`, or for a release verification.
- Concurrency is fixed at 2 in `turbo.json`. Never pass `--concurrency`, and never start a second turbo run in the same worktree while one runs.
- `turbo watch` is not used.
- A new recurring workflow becomes a turbo task with declared inputs, outputs and `dependsOn`, never a wrapper script.
- `pnpm e2e` and `pnpm verify` have their own runners until they move into the graph.
- CI (`.github/workflows/ci.yml`) runs `pnpm verify`'s E2E legs with release.yml's own commands on each push to main, each trusted same-repository pull request and on demand, on GitHub-hosted runners with the harnesses and runtimes pinned in `.github/actions/e2e-tools`. `.github/e2e-elsewhere` names the checks the Linux jobs leave out and why; release.yml reads it too. The agent tier (`pnpm e2e --tier agent`) still runs locally until it moves into CI.

Status: in force.
