# AGENTS.md

Project rules live in [`.agents/rules/`](.agents/rules/). Read them before changing code in this repository.

**No band-aid fixes.** Solve root causes from the architecture and domain model; when a clean solution needs a
structural refactor or a breaking change, propose a concrete plan to the owner instead of a workaround or special case.

## Verifying a change

```sh
pnpm install && pnpm build   # the binary and its harness plugins in packages/cli/dist/
pnpm typecheck && pnpm test  # lint, types, unit tests on fakes
pnpm e2e <area|id>           # E2E checks: the built binary, real runtimes and harnesses, a fake model
pnpm verify [area…]          # all of the above, then E2E on a curl and an npm install of this checkout
```

A pull request's full E2E runs in CI; locally, run only the checks you are changing. To say a change works, run the
[`verify-features`](.agents/skills/verify-features/SKILL.md) skill.
