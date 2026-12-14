# Testing

1. What vibest can do, and when each capability counts as working, is written in [docs/features/](../../docs/features/), one file per area, each capability under its id. A new or changed capability goes there, and the E2E check about it carries that id in its name.
2. Effect modules consume side-effecting dependencies through `Context` services. Unit tests provide isolated Test Layers, never live host implementations. Use unit tests for complex logic and real regressions; test behaviour through the interface, not implementation details, and keep that coverage when simplifying tests. Do not run Git. Test `Git.Service` consumers with in-memory repository facts from `FakeGit.layers` (`packages/core/fakes/fake-git.ts`). Processes come from the scripted `ChildProcessSpawner` in `@vibest/core/fakes/spawner`, which starts none; `Git.layer` is tested through it too. `vibest/no-live-platform-in-tests` keeps live platform services out of package tests, except a named list of adapter contract tests.
3. Unit tests use fakes, not installed runtimes or live terminal sessions. `@vibest/runtime-rex` has no `test` task: `pnpm test` and the pre-push hook do not run its tests. Its unit tests (`packages/runtime-rex/test/unit/`) are the task `test:unit`, named only by ci.yml and release.yml.
4. One E2E check: `pnpm e2e <area|id>`. One recorded real-model team run: `pnpm replay <id>`; recording one: `pnpm replay:record <id>` ([docs/testing/replay.md](../../docs/testing/replay.md)).
5. [CI](../../.github/workflows/ci.yml) runs build, typecheck, lint, formatting checks and unit tests on pushes to main and trusted same-repository pull requests. Do not run CI on external pull requests or use live models in CI. E2E gates only a release (release.yml, and its dry run); a pull request's or a push's CI runs no E2E. Locally, run only the checks the change touches; to run the full E2E on a branch, start ci.yml by hand (`gh workflow run ci.yml -R vibest-dev/vibest --ref <branch>`).
6. E2E exercises built-in plugin behaviour (harness and runtime transforms, environment hooks, session reads) through file
   plugins in the world's folders, which vibestd loads as built-ins because the world sets `VIBEST_TEST_BUILTINS` to
   them. The variable is test tooling: it is never named in user docs, help or the README.
7. To say a change works, run the [`verify-features`](../skills/verify-features/SKILL.md) skill.

Status: in force.
