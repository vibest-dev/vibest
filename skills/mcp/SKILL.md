---
name: mcp
description: Inspect and call MCP servers, tools, resources, and remote SEP-2640 skills via `vibest api mcp.*`, run multi-tool JavaScript in the Psychoscript CodeMode sandbox (`vibest api codemode.execute`), handle truncated `ToolOutput` spills, and create or manage scheduled/event-driven automations (`vibest api automation.*`). Use whenever working with MCP servers, CodeMode, remote MCP skills/events, or background automations.
---

# MCP, CodeMode & Automations

Use `vibest api mcp.*` to discover and invoke MCP servers (configured in `~/.vibest/mcp.json`, added by the user with `vibest api mcp.add`), `vibest api codemode.execute` to run sandboxed JavaScript across multiple tools in one call, and `vibest api automation.*` to schedule recurring or event-driven automations. Each prints vibestd's answer as JSON; `vibest api <operation> --help` shows every field.

## Inspect & Discover

- `vibest api mcp.add --server <name> --data '{"type":"local","command":["npx","-y","@modelcontextprotocol/server-filesystem","/dir"]}'` — add a local stdio MCP server, or `vibest api mcp.add --server <name> --data '{"type":"remote","url":"<url>"}'` for a remote HTTP MCP server. Only the user runs it; it is refused in a session.
- `vibest api mcp.list` — list configured MCP servers and their status.
- `vibest api mcp.tools --server <server>` — list the tools on `<server>` (leave `--server` out for every server).
- `vibest api mcp.describe --server <server> --tool <tool>` — full JSON Schema and details for a single tool.
- `vibest api codemode.declarations [--server <server>]` — TypeScript `declare const tools` declarations for CodeMode, in `declarations` (`--server vibest` shows the built-in read-only `tools.vibest.*`).
- `vibest api mcp.skills --server <server>` — list SEP-2640 remote `skill://` documents advertised by `<server>`.
- `vibest api mcp.events --server <server>` — list SEP-3415 event types advertised by `<server>`.
- `vibest api mcp.search --q <query>` — search cached tool names and descriptions across servers.

## Read & Call

- `vibest api mcp.read --server <server> --uri <uri>` — read an MCP resource or SEP-2640 `skill://` document (SHA-256 digest verified).
- `vibest api mcp.call --server <server> --tool <tool> --data '{"arguments":{…}}'` — invoke a single MCP tool; `arguments` is the tool's JSON object argument (`--data @<file>` reads the JSON from a file).

## CodeMode (`vibest api codemode.execute`)

Prefer `vibest api codemode.execute` over multiple sequential shell calls whenever chaining tools, calling tools in parallel, or filtering/aggregating large results before returning them to context.

```sh
vibest api codemode.execute [--servers <s1> ...] --code '<js code>'
vibest api codemode.execute [--servers <s1> ...] --code @<path.js>
vibest api codemode.execute --code @<path.js> --data '{"bindings":{"input":<json>},"limits":{"timeoutMs":60000}}'
```

- Runs async ES2023 JavaScript in the Psychoscript sandbox (top-level `await` and `return` supported; no `fetch`, `fs`, `process`, or `eval`).
- Globals available inside the script:
  - `tools.<server_ident>.<tool_ident>(args)` — hyphenated server/tool names map to `snake_case` identifiers (check exact names with `vibest api codemode.declarations [--server <server>]`).
  - `tools.vibest.*` — built-in read-only Vibest queries such as `tools.vibest.session_list()`, `tools.vibest.project_info()`, `tools.vibest.mcp_list()`, `tools.vibest.automation_list()`.
  - `input` — the JSON value passed as `bindings.input` in `--data`.
  - `load(key)` / `store(key, value)` — key-value scratch storage within execution.
- Use `Promise.all([...])` to batch parallel calls and filter/summarize data in JS before returning.

## Oversized Output Spills (`ToolOutput`)

Tool and CodeMode outputs exceeding **2,000 lines** or **50 KiB** are automatically truncated at UTF-8/grapheme boundaries and spilled in full to a `spill_*` file in your project scratchpad (`$VIBEST_SCRATCHPAD_DIR`) (the exact file path is printed in the truncation notice). Search or slice that file with `rg`, `grep`, `sed`, or `head` instead of reading the entire file into context.

## Automations (`vibest api automation.*`)

Create scheduled or event-driven background automations:

```sh
vibest api automation.create --name <name> [--expires '<time>'] --data '{"trigger":<trigger>,"action":<action>}'
```

- `trigger` is one of `{"type":"at","at":"<time>"}` (an instant with an offset, a wall-clock time such as `"2026-10-27T09:00"`, or `"in 10 minutes"`), `{"type":"every","every":"<duration>"}`, `{"type":"cron","cron":"<expr>"}` (each of these three takes `"tz":"<iana zone>"`), or `{"type":"event","server":"<server>","event":"<event>","args":{…}}`.
- `every` accepts durations such as `"30 seconds"`, `"10 minutes"`, `"2 hours"`, or shorthand like `"30s"`, `"10m"`, `"2h"`.
- `action` is `{"type":"prompt","prompt":"<text>"}` or `{"type":"code","code":"<js>","args":<json>}`, either with an optional `"to"`: `{"sessionId":"<id>"}` or `{"agent":"<agent id>"}`. Put a long script in a JSON file and pass `--data @<file.json>`.

- Running `vibest api automation.create` inside an agent session automatically binds your `VIBEST_SESSION_ID` as the default delivery target (override with `"to"` in the action).
- `"to":{"agent":"<id>"}` starts one new session of that agent per run, as `vibest run` does: it waits in `vibest list` when no slot is free, and a run never starts it twice. A run whose start is refused pauses the automation, and `vibest api automation.get --automation-id <id>` shows the reason in `lastOutput`.
- **0-token CodeMode gate (a `code` action)**:
  - Receives `input = { state, now, runs, args, event? }` (plus `tools.*`).
  - Return nothing / `null` (or `{ state }` without `send`) to stay silent and spend **0 LLM tokens**.
  - Return `{ state?, done?, send: { prompt, to? } }` to wake the target session with a message (set `done: true` to mark the automation finished).
- Manage automations:
  - `vibest api automation.list` — list automations and their status/run counts.
  - `vibest api automation.get --automation-id <id>` — inspect full details, `runCount`, `state`, and schedule.
  - `vibest api automation.pause --automation-id <id>` / `vibest api automation.resume --automation-id <id>` — pause or resume an automation.
  - `vibest api automation.runNow --automation-id <id>` — trigger an immediate run and return its result.
  - `vibest api automation.update --automation-id <id> [--code @<file.js> | --code '<js>' | --prompt '<text>'] [--data '{"trigger":<trigger>,"to":<target>}']` — change an automation in place; only the given fields change, and the id and history stay. A new script is checked like at create, and once it passes the failure count is cleared and a paused automation resumes.
  - `vibest api automation.remove --automation-id <id>` — delete an automation.
- Your code automations are yours to keep working. A script is checked against the tools CodeMode offers now when you create it; one that does not fit is refused with the errors. When one of them is paused (its script stopped fitting after an update, it returned an invalid result, or it kept failing), you get a message naming it, why, and the commands to repair it: read the current tools with `vibest api codemode.declarations`, fix the script, and run `vibest api automation.update --automation-id <id> --code @<file.js>` without waiting to be asked. The message goes to one party only: the session that created the automation; if that session is archived, the automation's target instead (a session target gets the message, an agent target is started with it as its task); if neither can take it, the user's attention queue. So when you receive such a message as a target, the repair is yours.
