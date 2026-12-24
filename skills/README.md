# Built-in skills

Each skill lives in `<name>/SKILL.md` with `name` and `description` in frontmatter. Generate `a2ui` with the
`packages/a2ui` codegen task.

- `packages/cli/script/build.ts` packs tracked skill files into vibestd's assets.
- `packages/cli/script/build-harnesses.ts` copies skill directories into the Claude, Pi, Antigravity and OpenCode
  bundles. Grok uses `vibest skill get <name>` instead.
- `skills/skills.go` embeds the skill bodies for `vibest skill ls` and `vibest skill get`, and the `.js` files beside
  them for `vibest skill get <name> <file>`.
  `go/cli/skills_test.go` compares each embedded body with its source.
