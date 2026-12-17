---
name: mcp
description: Inspect and call MCP servers, tools, resources, and remote SEP-2640 skills via `vibest mcp`, run multi-tool JavaScript in the Psychoscript CodeMode sandbox (`vibest mcp exec`), handle truncated `ToolOutput` spills, and create or manage scheduled/event-driven automations (`vibest automation`). Use whenever working with MCP servers, CodeMode, remote MCP skills/events, or background automations.
---

# MCP, CodeMode & Automations

Use `vibest mcp` to discover and invoke MCP servers (configured in `~/.vibest/mcp.json`, added via `vibest mcp add`), `vibest mcp exec` to run sandboxed JavaScript across multiple tools in one call, and `vibest automation` to schedule recurring or event-driven automations.

## Inspect & Discover

- `vibest mcp add <name> -- npx -y @modelcontextprotocol/server-filesystem /dir` — add a local stdio MCP server (use `--` before command arguments like `-y`), or `vibest mcp add <name> --url <url>` for a remote HTTP MCP server.
- `vibest mcp ls` — list the configured MCP servers you can see (an agent's `mcpServers` narrows them) with their status; a disabled one is listed but cannot be called.
- `vibest mcp get <server>` — list the tools on `<server>` (with compact TypeScript input signatures), as `{data, cursor}`.
- `vibest mcp get <server> <tool>` — full JSON Schema and details for a single tool.
- `vibest mcp types [server]` — emit TypeScript `declare const tools` declarations for CodeMode (`vibest mcp types vibest` shows built-in read-only `tools.vibest.*`).
- `vibest mcp get <server> --skills` — list SEP-2640 remote `skill://` documents advertised by `<server>`.
- `vibest mcp get <server> --events` — list SEP-3415 event types advertised by `<server>`.
- `vibest mcp search <query>` — search cached tool names and descriptions across servers.

## Read & Call

- `vibest mcp read <server> <uri>` — read an MCP resource or SEP-2640 `skill://` document (SHA-256 digest verified).
- `vibest mcp call <server> <tool> ['<json>']` (or `vibest mcp call <server>.<tool> ['<json>']`) — invoke a single MCP tool with a JSON object argument.

## CodeMode (`vibest mcp exec`)

Prefer `vibest mcp exec` over multiple sequential shell calls whenever chaining tools, calling tools in parallel, or filtering/aggregating large results before returning them to context.

```sh
vibest mcp exec [--server <s1> ...] [--input '<json>'] [--timeout-ms <ms>] '<js code>'
vibest mcp exec [--server <s1> ...] [--input '<json>'] --code-file <file name>
```

- `--code-file` names a file in your codemode folder (its path is in your `<vibest>` block), never a path; vibestd reads it. Write longer code there once and run it by name.

- Runs async ES2023 JavaScript in the Psychoscript sandbox (top-level `await` and `return` supported; no `fetch`, `fs`, `process`, or `eval`).
- Globals available inside the script:
  - `tools.<server_ident>.<tool_ident>(args)` — hyphenated server/tool names map to `snake_case` identifiers (check exact names with `vibest mcp types [server]`).
  - `tools.vibest.*` — built-in read-only Vibest queries such as `tools.vibest.session_list()`, `tools.vibest.project_current()`, `tools.vibest.mcp_list()`, `tools.vibest.automation_list()`.
  - `input` — parsed JSON value passed via `--input '<json>'`.
  - `load(key)` / `store(key, value)` — key-value scratch storage within execution.
- Use `Promise.all([...])` to batch parallel calls and filter/summarize data in JS before returning.

## Oversized Output Spills (`ToolOutput`)

Tool and CodeMode outputs exceeding **2,000 lines** or **50 KiB** are automatically truncated at UTF-8/grapheme boundaries and spilled in full to a `spill_*` file in your project scratchpad (the exact file path is printed in the truncation notice). Search or slice that file with `rg`, `grep`, `sed`, or `head` instead of reading the entire file into context. This cap is inside the tool result. A later CLI answer over 20 KiB may point at a JSON file that still contains the truncated result; `--full` prints that outer JSON only and does not expand this inner spill.

## Automations (`vibest automation`)

Create scheduled or event-driven background automations:

```sh
vibest automation create <name> \
  (--at '<time>' | --every '<dur>' | --cron '<expr>' | --event-server <s> --event <ev> [--event-args '<json>']) \
  [--send-to <session> | --run-agent <agent>] [--time-zone <iana>] [--expires '<time>'] \
  (--code-file <file name> [--code-args '<json>'] | -- '<prompt>')
```

An automation is a deferred `vibest send` (`--send-to`) or a deferred `vibest run --agent` (`--run-agent`), and its prompt is written the same way, after `--`.

- `--every` accepts durations such as `"30 seconds"`, `"10 minutes"`, `"2 hours"`, or shorthand like `"30s"`, `"10m"`, `"2h"`.

- With no target, each run sends to the session that created the automation (you). A `--send-to` target must be a session of the same project. A `--run-agent` target starts each run as a child of the session that created the automation, so that session must still exist: once it is archived, the automation pauses at its next run.
- `--run-agent <agent>` starts one new session of that agent per run, as `vibest run` does: it waits in `vibest ls` when no slot is free, and a run never starts it twice. A run whose start is refused pauses the automation, and `vibest automation get <id>` shows the reason in `lastOutput`.
- **0-token CodeMode gate (`--code-file <file name>`)**:
  - Write the code into a file of your codemode folder (its path is in your `<vibest>` block) and name the file; vibestd reads it at create or update and keeps the code, so `vibest automation get <id>` shows it as `action.code`.
  - Receives `input = { state, now, runs, args, event? }` (plus `tools.*`); `args` is the `--code-args` value.
  - Return nothing / `null` (or `{ state }` without `send`) to stay silent and spend **0 LLM tokens**.
  - Return `{ state?, done?, send: { prompt, target? } }` (`target`: `{ type: "send", sessionId }` or `{ type: "run", agent }`) to wake the target session with a message (set `done: true` to mark the automation finished).
- Manage automations:
  - `vibest automation ls` — list automations and their status/run counts.
  - `vibest automation get <id>` — inspect full details, `runCount`, `state`, and schedule.
  - `vibest automation pause <id>` / `vibest automation resume <id>` — pause or resume an automation.
  - `vibest automation run-now <id>` — trigger an immediate run and return its result.
  - `vibest automation update <id> [--at|--every|--cron <when> [--time-zone <zone>]] [--code-file <file name>] [--code-args '<json>'] [--send-to <session>|--run-agent <agent>] [-- '<prompt>']` — change an automation in place; only the given fields change, and the id and history stay. New code is checked like at create, and once it passes the failure count is cleared and a paused automation resumes.
  - `vibest automation remove <id>` — delete an automation.
- Your code automations are yours to keep working. A script is checked against the tools CodeMode offers now when you create it; one that does not fit is refused with the errors. When one of them is paused (its script stopped fitting after an update, it returned an invalid result, or it kept failing), you get a message naming it, why, and the commands to repair it: read the current tools with `vibest mcp types`, fix the code in a file of your codemode folder, and run `vibest automation update <id> --code-file <file name>` without waiting to be asked. The message goes to one party only: the session that created the automation; if that session is archived, the automation's target instead (a `--send-to` target gets the message, a `--run-agent` target is started with it as its task); if neither can take it, the user's attention queue. So when you receive such a message as a target, the repair is yours.
