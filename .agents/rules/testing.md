# Testing

1. What vibest can do, and when each capability counts as working, is written in [docs/features/](../../docs/features/), one file per area, each capability under its id. A new or changed capability goes there, and the E2E check about it carries that id in its name.
2. Effect modules consume side-effecting dependencies through `Context` services. Unit tests provide isolated Test Layers, never live host implementations. Use unit tests for complex logic and real regressions; test behaviour through the interface, not implementation details, and keep that coverage when simplifying tests. Do not run Git. Test `Git.Service` consumers with in-memory repository facts from `FakeGit.layers` (`packages/core/fakes/fake-git.ts`). Processes come from the scripted `ChildProcessSpawner` in `@vibest/core/fakes/spawner`, which starts none; `Git.layer` is tested through it too. `vibest/no-live-platform-in-tests` keeps live platform services out of package tests, except a named list of adapter contract tests.
3. Unit tests use fakes, not installed runtimes or live terminal sessions. `@vibest/runtime-rex` has no `test` task: `pnpm test` and the pre-push hook do not run its tests. Its unit tests (`packages/runtime-rex/test/unit/`) are the task `test:unit`, named only by ci.yml and release.yml.
4. For ordinary changes, run focused checks for the affected work on hosted CI. Reserve full verification for a release or an explicit request. See the [verification guide](../../tools/verify/README.md) for selectors and [replay](../../docs/testing/replay.md) for recorded runs.
5. [CI](../../.github/workflows/ci.yml) runs build, typecheck, lint, format checks and unit tests on main pushes and trusted same-repository pull requests, never E2E. Do not run CI on external pull requests or use live models in CI. E2E gates only releases (including dry runs); branch E2E requires manual dispatch. The `agent` tier is outside CI. Report [excluded checks](../../.github/e2e-elsewhere) as not run by the gate. For a manual CI run, report the separate `e2e-deferred` results as non-gating evidence.
6. E2E exercises built-in plugin behaviour (harness and runtime transforms, environment hooks, session reads) through file
   plugins in the world's folders, which vibestd loads as built-ins because the world sets `VIBEST_TEST_BUILTINS` to
   them. The variable is test tooling: it is never named in user docs, help or the README.
7. Before saying a change works, use the [`verify-features`](../skills/verify-features/SKILL.md) skill to assess evidence for the requested capabilities.

Status: in force.
