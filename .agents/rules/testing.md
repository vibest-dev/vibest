# Testing

1. What vibest can do, and when each capability counts as working, is written in [docs/features/](../../docs/features/), one file per area, each capability under its id. A new or changed capability goes there, and the E2E check about it carries that id in its name.
2. Unit tests run no git: they state the repository facts they need on the in-memory `FakeGit` (`packages/core/fakes/fake-git.ts`). The exceptions: `packages/core-test/test/git.test.ts` tests the live `Git` layer against real git with its own `HOME` and identity.
3. Live runtime tests are skipped when their runtime is not on `PATH`: `packages/runtime-herdr-test/test/runtime-herdr-subagent.test.ts`, `runtime-herdr-entry.test.ts`, `runtime-herdr-contract.test.ts` and `runtime-herdr-close.test.ts` need herdr (the first two start a real Pi when it is on `PATH`); `packages/runtime-herdr-core/test/runtime-herdr-core.test.ts` needs `hc`. `@vibest/runtime-rex` has no `test` task: `pnpm test` and the pre-push hook schedule none of its files. Its unit tests (`packages/runtime-rex/test/unit/`) are the task `test:unit`, named only by ci.yml and release.yml; `packages/runtime-rex/test/runtime-rex.test.ts` (an installed Rex: `REX_BIN`, `/Applications/Rex.app` or `/Applications/Rex Beta.app`) is the unscheduled package script `test:app`, run by hand: `pnpm --filter @vibest/runtime-rex run test:app`.
4. One E2E check: `pnpm e2e <area|id>`. One recorded real-model team run: `pnpm replay <id>`; recording one: `pnpm replay:record <id>` ([docs/testing/replay.md](../../docs/testing/replay.md)).
5. E2E gates only a release (release.yml, and its dry run); a pull request's or a push's CI runs no E2E. Locally, run only the checks the change touches; to run the full E2E on a branch, start ci.yml by hand (`gh workflow run ci.yml -R vibest-dev/vibest --ref <branch>`).
6. E2E exercises built-in plugin behaviour (harness and runtime transforms, machine hooks, session reads) through file
   plugins in the world's folders, which vibestd loads as built-ins because the world sets `VIBEST_TEST_BUILTINS` to
   them. The variable is test tooling: it is never named in user docs, help or the README.
7. To say a change works, run the [`verify-features`](../skills/verify-features/SKILL.md) skill.

Status: in force.
