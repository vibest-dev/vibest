# Builtin skills

Agent Skills (`<name>/SKILL.md`, `name` and `description` frontmatter) for vibest sessions: `core` (what vibest is, the command map, and which skill to read), `delegate` (dispatch with `vibest run`, track with `vibest ls`, read `vibest result`, follow up with `vibest send`), `pipeline` (plan, implement, review, pull request), and `mcp` (inspect/call MCP servers, run Psychoscript CodeMode via `vibest mcp exec`, handle `ToolOutput` spills, and manage `vibest automation` automations).
A subagent's result reaches the entry session only when the subagent sends it with `vibest send`; otherwise it is read with `vibest result`. The user stays in the loop and may step into any pane.

Each harness integration links `skills` to `skills/` in the source tree (`packages/harness-claude/skills`, `packages/harness-cursor/skills`, `packages/harness-pi/src/skills`, `packages/harness-agy/skills`). `packages/cli/script/build-harnesses.ts` dereferences those symlinks and copies every skill (`core`, `delegate`, `pipeline`, `mcp`) into `harnesses/<harness>/skills/` (`harnesses/agy/vibest/skills/` for agy). Grok gets no copy: its sessions read the skills through `vibest skill`. That directory is part of the `harnesses/` bundle the npm package and the release archive already ship. The plugins load at launch; the only write to a harness's own config is agy's plugin entry, which `vibest harness setup agy` adds after the user confirms it.

In Pi, the `@vibest/harness-pi` extension returns `skillPaths` from `resources_discover` in every vibest session, and Pi does not receive `--no-skills`, so the user's own Pi skills stay loaded. In Claude Code and Cursor, `--plugin-dir` loads the plugin's `skills/` directory and neither CLI has a supported setting to turn off only a loaded plugin's skills for a subagent launch, so every Claude and Cursor session sees them.

`packages/cli/script/build.ts` also packs `skills/` into vibestd's embedded assets as `skills/`; `crates/vibest` embeds `skills/` at compile time for `vibest skill ls` and `vibest skill get`, and a source run reads this directory.

Plain files: the copy is the build, not a package.
