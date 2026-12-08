# AGENTS.md

## Guidelines

Project rules live in [`.agents/rules/`](.agents/rules/). Read them before changing code in this repository.

**No band-aid fixes or patch-style additions.** Reject band-aid or patch-style bug fixes and feature additions. Always
solve root causes from the overall architecture and domain model; when a clean solution calls for structural refactoring
or a breaking change, propose a concrete plan to the owner rather than bolting on workarounds or special cases.

## Verifying a change

```sh
pnpm install && pnpm build   # packages/cli/dist/vibest and its harness plugins in packages/cli/dist/harnesses/
pnpm typecheck && pnpm test  # fakes, no model; the live tests below run only when herdr, hc or Pi is on PATH
pnpm e2e [area…]             # scripted checks: the built binary, real herdr and harnesses
pnpm verify [area…]          # the superset: all of the above, then the E2E checks on a curl and an npm install of this checkout
```

How to run and when to force a run: [.agents/rules/turbo.md](.agents/rules/turbo.md).

Where E2E runs: CI (`.github/workflows/ci.yml`) runs `pnpm verify`'s E2E legs with release.yml's own commands on
each push to main, each trusted same-repository pull request and on demand (workflow_dispatch), on GitHub-hosted
runners with the harnesses and runtimes pinned in `.github/actions/e2e-tools`: the release archive and npm tarballs are
built once, then one Linux job per suite of areas on the curl install, one on the npm install, and one macOS job for
the checks that need Rex. `.github/e2e-elsewhere` names the checks the Linux jobs leave out and why; release.yml reads
it too. The agent tier (a real harness on a real model) runs in CI on main only (each push, nightly and on demand), never on a pull request: `e2e · agent` (H17, H21, agy H9-H14) and `e2e · rex agent` (RX3, RX4), each step only once the owner has set its secrets (`FX_TCPA_KEY`, `VIBEST_E2E_GLM_URL`, `GEMINI_API_KEY`) in the `agent-tier` environment, which only main may use; the provider address is read from `VIBEST_E2E_GLM_URL` only, E2E redacts these values and the address's origin, host and hostname from its evidence and fails on a leak, and the steps with a secret upload no evidence. A pull request's full E2E is CI's; locally, run the checks you are changing
(`pnpm e2e <area|id>`).

Unit tests run no git: they state the repository facts they need on the in-memory `FakeGit`
(`packages/core/fakes/fake-git.ts`). The exceptions are `packages/core/test/git.test.ts`, which tests the live `Git`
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
