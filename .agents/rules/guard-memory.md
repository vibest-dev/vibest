# Guard and Memory

1. Every new path that opens a terminal grants the harness the project folder and the project scratchpad (their absolute paths are in the session facts) without permission prompts (Claude: `permissions.additionalDirectories` in inline `--settings` plus `Read`/`Edit` allow rules; agy: inline `--settings {"allowNonWorkspaceAccess":true}`; never `--add-dir` on Claude, which also loads skills/commands/agents and prompts, nor on agy, where an added folder reorders the workspace and moves the command working directory).
2. The project scratchpad is for temporary handoffs, task briefs and working files. Archiving a session leaves it intact.
   Keep persistent, human-facing deliverables only in the project folder's `artifacts/`. See [Layout](../../packages/schema/src/layout.ts) for paths.
3. Pre-tool guard checks run through `@vibest/plugin` hooks (`ctx.tool.hook("experimental.execute.before", ...)`). `AgentDefinition` carries no per-agent `guard` callback.
4. Core decodes `PreToolUse`, resolves `cwd` and refuses malformed input. The [built-in tool hook](../../packages/schema/src/plugin-context.ts)
   sees `sessionId` and `projectId`. The [public hook](../../packages/schema/src/plugin-public.ts) sees only `sessionId`, `agent` and `directory` on the session.
5. The builtin plugin `vibest.guard` (`packages/plugin-builtins/src/guard.ts`) uses only `@vibest/plugin/builtin` and enforces minimal protocol self-protection invariants on shell tools (`bash`, `powershell`, `shell`):
   - Running `vibest` with `VIBEST_SESSION_ID` assigned, exported, unset, or cleared anywhere in the command (since caller identity comes from `VIBEST_SESSION_ID`).
   - Invoking socket/HTTP tools (`curl`, `nc`, `ncat`, `socat`, `wget`) targeting `vibestd`'s Unix socket (`vibest.sock`), or `vibest harness hook` (the hook scripts' transport to that socket), so an agent cannot forge hook calls.
6. Everything else (`hc`, `rex`, `herdr`, `~/.vibest`, `gh`, file edits) is allowed by default unless a user plugin refuses it with `ToolRefused({ reason })`. An agent runs every `vibest` command the user does, within its own project; that boundary is enforced where each call runs (`packages/server/src/handlers/caller.ts`), not in the guard.
7. The guard checks what a tool call says; it is not a sandbox. A call is allowed unless a `tool.hook("experimental.execute.before")` plugin refuses it, and such a hook that crashes or times out is logged and skipped so a broken user plugin does not brick all tool calls.

Status: in force (`packages/core/src/agent/guard.ts`, `packages/plugin-builtins/src/guard.ts`).
