# Builtin skills

Agent Skills (`<name>/SKILL.md`, `name` and `description` frontmatter) for vibest sessions: `core` (what vibest is, the command map, and which skill to read), `delegate` (dispatch with `vibest run`, track with `vibest ls`, read `vibest result`, follow up with `vibest send`), `pipeline` (plan, implement, review, pull request), `deep-research` (several agents research a question, then check each other's findings), `brainstorm` (several agents propose ways to do something, the user chooses), `bug-hunt` (several agents follow different causes of one bug), `swarm` (one large piece of work split between agents that talk to each other), `attention` (ask the person through the attention queue), `a2ui` (write the ui as A2UI Express; generated from `packages/a2ui` by its `codegen` task), `mcp` (inspect/call MCP servers, run Psychoscript CodeMode via `vibest mcp exec`, handle `ToolOutput` spills), and `automation` (manage `vibest automation` automations and CodeMode gates, including waiting for CI or a pull request).
A subagent's result reaches its root session only when the subagent sends it with `vibest send`; otherwise it is read with `vibest result`. The user stays in the loop and may step into any pane.

Each harness integration's `skills` links here. `packages/cli/script/build-harnesses.ts` copies the skills into each
harness's `harnesses/` bundle (none for Grok, whose sessions read them through `vibest skill`), `packages/cli/script/build.ts`
packs them into vibestd's assets, and `skills/skills.go` embeds them in `bin/vibest` for `vibest skill ls` and `vibest skill get`
(`packages/cli/test/help-and-skills.test.ts` compares each with its source). The plugins load at launch; the only
write to a harness's own config is agy's plugin entry, which `vibest harness setup agy` adds after the user confirms it.

In Pi, the `@vibest/harness-pi` extension returns `skillPaths` from `resources_discover` in every vibest session, and Pi does not receive `--no-skills`, so the user's own Pi skills stay loaded. In Claude Code, `--plugin-dir` loads the plugin's `skills/` directory and the CLI has no supported setting to turn off only a loaded plugin's skills for a subagent launch, so every Claude session sees them.

Plain files: the copy is the build, not a package.
