# AGENTS.md

Project rules live in [`.agents/rules/`](.agents/rules/). Read them before changing code in this repository.
Use the [design and review checklist](.agents/rules/way-of-working.md) when planning or reviewing a change.

## Engineering principles

- Fix the whole class of problems at its root in the architecture or domain model.
- Remove the cause before adding defensive branches for individual symptoms.
- Use the native capabilities of existing tools before building another implementation on top of them.
- Delete unnecessary code even if it is finished, tested, or approved. Past effort is not a reason to keep it.
- Leave the system easier to understand for someone who did not work on the refactor.

When a clean solution needs a structural refactor or a breaking change, propose a concrete plan to the owner instead of a workaround or special case.
