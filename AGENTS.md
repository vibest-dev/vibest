# AGENTS.md

## Guidelines

Project rules live in [`.agents/rules/`](.agents/rules/). Read them before changing code in this repository.

**No band-aid fixes or patch-style additions.** Reject band-aid or patch-style bug fixes and feature additions. Always
solve root causes from the overall architecture and domain model; when a clean solution calls for structural refactoring
or a breaking change, propose a concrete plan to the owner rather than bolting on workarounds or special cases.

## Verifying a change

```sh
pnpm install && pnpm build   # packages/cli/dist/vibest and its harness plugins in packages/cli/harnesses/
pnpm typecheck && pnpm test  # fakes, no model; the live tests below run only when herdr, hc or Pi is on PATH
pnpm typecheck:affected && pnpm test:affected  # only the tasks your change since origin/main touches
pnpm e2e [area…]             # scripted checks: the built binary, real herdr and harnesses
pnpm verify [area…]          # the superset: all of the above, then the E2E checks on a curl and an npm install of this checkout
```

Turborepo caches every build, typecheck and test task in one cache shared by all worktrees of this checkout, so a
task whose inputs did not change is replayed, not run. While you work, use the `:affected` variants; before you hand
a change over, run the full `pnpm typecheck && pnpm test`, which is mostly cache hits. `TURBO_FORCE=true` reruns
everything; use it only to prove a change to a task's inputs in `turbo.json`.

Every heavy script (each package's typecheck, test and build, `pnpm lint`, the cargo scripts and each E2E check) runs
through `tools/slot.ts` and takes one machine slot. All worktrees of this checkout share the slots: at most the core
count minus 2 run at once, and a new one starts only while the load average is below the core count. A script that has
to wait prints what it is waiting for and who holds the slots. Let it wait: do not stop other agents' runs, and do not
start parallel invocations to get past it. When a holder is killed, its slot is taken over 5 seconds later.

Unit tests run no git: they state the repository facts they need on the in-memory `FakeGit`
(`packages/testkit/src/fake-git.ts`). The exceptions are `packages/core/test/git.test.ts`, which tests the live `Git`
layer against real git with its own `HOME` and identity, `e2e/test/release-build.test.ts`, which reads this checkout's
git, and the live herdr tests
`packages/runtime-herdr/test/runtime-herdr-subagent.test.ts`, `runtime-herdr-entry.test.ts`, `runtime-herdr-contract.test.ts` and `runtime-herdr-close.test.ts`, which are skipped without herdr
(the first two start a real Pi when it is on `PATH`), and `packages/runtime-herdr-core/test/runtime-herdr-core.test.ts`, which is skipped without `hc`.

The scripts do not say a change works on their own. What vibest can do, and when each
capability counts as working, is written in plain language in [docs/features/](docs/features/), one file per area,
each capability under its id; a new or changed capability goes there, and the E2E check about it carries that id in its
name. To say a change works, an agent runs the `verify-features` skill
([.agents/skills/verify-features/SKILL.md](.agents/skills/verify-features/SKILL.md)): read the capabilities, run `pnpm
verify`, use its results, verify the rest by hand in an isolated real environment, and report each capability with
evidence. E2E gives every run a temp
`VIBEST_HOME` and the user's real `HOME` (the harness logins live there), reads the user's harness config without
writing it, and leaves evidence in `e2e/evidence/<run>/`. Do not run a bare `vibest` against the user's own
`~/.vibest` or herdr session to try a change; add or run an E2E check instead.
