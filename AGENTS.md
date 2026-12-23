# AGENTS.md

Project rules live in [`.agents/rules/`](.agents/rules/). Read them before changing code in this repository.
Use the [design and review checklist](.agents/rules/way-of-working.md) when planning or reviewing a change.

## Rules and skills

- A **rule** is a constraint that always applies. Keep procedures out of rules.
- A **skill** is a procedure for a specific task. Load it only for that task. Pi reads [`.agents/skills/`](.agents/skills/);
  [Claude Code's release link](.claude/skills/release) points to the same release skill.

Remove unnecessary code even if it was already tested or approved. When a clean solution needs a structural refactor or a breaking change, propose a concrete plan to the owner instead of a workaround or special case.
