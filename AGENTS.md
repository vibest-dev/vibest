# AGENTS.md

Project rules live in [`.agents/rules/`](.agents/rules/). Read them before changing code in this repository.

**No band-aid fixes.** Solve root causes from the architecture and domain model; when a clean solution needs a
structural refactor or a breaking change, propose a concrete plan to the owner instead of a workaround or special case.

Before you push, run `pnpm build && pnpm typecheck && pnpm test` and `pnpm e2e <id>` for the E2E checks your change touches; CI runs everything else.
