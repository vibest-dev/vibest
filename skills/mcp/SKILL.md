---
name: mcp
description: Inspect and call MCP servers, tools, resources, and remote SEP-2640 skills via `vibest mcp`, run multi-tool JavaScript in the Psychoscript CodeMode sandbox (`vibest mcp exec`), and handle truncated `ToolOutput` spills. Use whenever working with MCP servers, CodeMode, or remote MCP skills/events.
---

# MCP & CodeMode

Use `vibest mcp` to discover and invoke MCP servers (configured in `~/.vibest/mcp.json`, added via `vibest mcp add`), and `vibest mcp exec` to run sandboxed JavaScript across multiple tools in one call. Scheduled and event-driven automations, including CodeMode gates, are the `automation` skill (`vibest skill get automation`).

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

- `--code-file` names a file in your codemode folder (its path is in your Session section), never a path; vibestd reads it. Write longer code there once and run it by name.

- Runs async ES2023 JavaScript in the Psychoscript sandbox (top-level `await` and `return` supported; no `fetch`, `fs`, `process`, or `eval`).
- Globals available inside the script:
  - `tools.<server_ident>.<tool_ident>(args)` — hyphenated server/tool names map to `snake_case` identifiers (check exact names with `vibest mcp types [server]`).
  - `tools.vibest.*` — built-in read-only Vibest queries such as `tools.vibest.session_list()`, `tools.vibest.project_current()`, `tools.vibest.mcp_list()`, `tools.vibest.automation_list()`.
  - `input` — parsed JSON value passed via `--input '<json>'`.
  - `load(key)` / `store(key, value)` — key-value scratch storage within execution.
- Use `Promise.all([...])` to batch parallel calls and filter/summarize data in JS before returning.

## Oversized Output Spills (`ToolOutput`)

Tool and CodeMode outputs exceeding **2,000 lines** or **50 KiB** are automatically truncated at UTF-8/grapheme boundaries and spilled in full to a `spill_*` file in your project scratchpad (the exact file path is printed in the truncation notice). Search or slice that file with `rg`, `grep`, `sed`, or `head` instead of reading the entire file into context. This cap is inside the tool result. A later CLI answer over 20 KiB may point at a JSON file that still contains the truncated result; `--full` prints that outer JSON only and does not expand this inner spill.
