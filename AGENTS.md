# AGENTS.md

Project rules live in [`.agents/rules/`](.agents/rules/). Read them before changing code in this repository.
Use the [design and review checklist](.agents/rules/way-of-working.md) when planning or reviewing a change.

## Rules and skills

- A **rule** ([`.agents/rules/`](.agents/rules/)) is a constraint that is always true whenever someone changes code: what
  must or must not hold. Rules are short and declarative, with no step-by-step procedure. Read them before changing code.
- A **skill** ([`.agents/skills/<name>/SKILL.md`](.agents/skills/)) is the procedure for a task done occasionally and on
  request: when to use it, the steps, the commands, what to check and what to report. Load it only when doing that task.
  Pi reads `.agents/skills/` itself; Claude Code finds a skill through a symlink in [`.claude/skills/`](.claude/skills/).

## Engineering principles

- Fix the whole class of problems at its root in the architecture or domain model.
- Remove the cause before adding defensive branches for individual symptoms.
- Use the native capabilities of existing tools before building another implementation on top of them.
- Delete unnecessary code even if it is finished, tested, or approved. Past effort is not a reason to keep it.
- Leave the system easier to understand for someone who did not work on the refactor.

When a clean solution needs a structural refactor or a breaking change, propose a concrete plan to the owner instead of a workaround or special case.
