# CodeMode

vibestd embeds a confined, resumable JavaScript bytecode interpreter (`@vibest/codemode`, powered by
`psychoscript/effect`) over `@vibest/mcp`, letting agents and CLI users execute multi-step JavaScript scripts that chain
tools across MCP servers in a single round-trip without intermediate LLM tokens. Each capability below says what it is
and when it counts as working.

## CM1. Hard-confined `psychoscript/effect` bytecode VM

Scripts execute inside `psychoscript/effect`'s confined bytecode interpreter with zero network (`fetch`), filesystem,
timers, `process`/`env`, or dynamic code evaluation (`eval`/`Function` are rejected). A built-in that a new
`psychoscript` brings stays off: `AbortSignal` (its `timeout` is a timer), `AbortController`, `DOMException`, `DataView`
and the typed arrays other than `Uint8Array` are `undefined`. No script starts from built-ins another one used, and a
binding named like a built-in is ignored. Wall-clock `timeoutMs` (default 30,000 ms) terminates infinite loops
(`while (true) {}`) with `outcome: "failed", error.kind: "timeout"`. `console.log`/`warn`/`error`/`info`/`debug` output is captured into `logs` whole; logs over 2,000 lines or 50 KiB are shown in part with a marker and kept whole in a file (the tool output spill), never cut silently.

## CM2. Lazy `Host.namespace` tool dispatch and runtime policy guard

Inside the VM, `tools` is exposed as a lazy `Host.namespace` (`tools.<server>.<tool>(args)` or
`tools["server"]["tool"](args)`) returning async host functions (`{ type: "async" }`) so `Promise.all` runs MCP calls
concurrently. MCP servers are never eagerly spawned or queried up front during execution: `vibestd` checks configured
server eligibility (`disabled`, `codemode !== false`, optional `--server` allowlist) and spawns/invokes only the
specific server called at runtime. An optional host `allowTool(path)` policy hook runs before every tool invocation and
fails with `error.kind: "tool_denied"` on violation (uncatchable by script `try/catch`). Syntax errors fail with
`error.kind: "parse_error"`, and `checkToolCalls(code, tools, servers)` checks a script without running it: it parses
the script and reports each `tools.<server>.<tool>` of the given servers that the tools do not declare under that exact
name, and each call whose object literal argument (or missing argument) has a name the tool does not take or lacks one it
requires.

## CM3. Native Effect v4 fiber supervision and cancellation

Each tool invocation runs as an Effect inside `Host.fn(..., { type: "async" })`, bounded by `maxToolCalls` (default 20)
and `timeoutMs` (default 30,000 ms). Interrupting the outer `execute` Effect immediately interrupts all in-flight MCP
tool Effects.

## CM4. Transactional `store` / `load` state

Scripts read initial state via `load(key)` and stage mutations via `store(key, value)` (deleting with
`store(key, undefined)`). Staged writes are returned in `storeWrites` only when the script succeeds (`outcome: "succeeded"`); any
thrown error, timeout, policy violation, or cancellation rolls back without emitting `storeWrites`.

## CM5. MCP <-> CodeMode bridge, unified `VibestApi` `tools.vibest.*`, HttpApi, and CLI

Enabled MCP servers (`codemode !== false`, not disabled) are exposed lazily as `tools.<server>.<tool>(args)`. Built-in
read-only `vibest` queries are derived directly from `OpenApi.fromApi(VibestApi)` under `tools.vibest.<operation>`
(default allowlist: `project.current`, `project.search`, `session.list`, `session.get`, `session.read`, `agent.list`,
`harness.list`, `harness.get`, `harness.models`, `automation.list`, `automation.get`, `mcp.list`, `experimental.mcp.skills`, `experimental.mcp.read`; configurable via
`codemode.vibest` in `~/.vibest/vibest.json`) and dispatched through the unified `VibestApi` HTTP pipeline with the
caller's headers so parameters, return shapes, and access control stay 100% identical to CLI and HTTP. A person's script
carries the folder it was started in, so `tools.vibest.session_list({})` there lists the sessions of that folder's
Project, as `vibest ls` does (P15).

Tool results are unwrapped cleanly (returning `structured` content or parsed JSON text when valid JSON) so scripts can
chain `Promise.all` and filter results directly. `server.ping` keeps the frozen `capabilities.codemode: true` of
0.0.2-beta.17, `vibestd` serves `POST /api/experimental/codemode/execute` and `GET /api/experimental/codemode/declarations`, and the CLI exposes `vibest mcp exec` (with
`--code-file <file name>`, `--input`, `--server`, `--timeout-ms`) and `vibest mcp types [server]`. A script's MCP servers are those of
`~/.vibest/mcp.json`, run as in MCP1; no request names a folder. A script runs only on the vibestd of its caller:
`experimental.codemode.execute` is not forwarded to another environment, and a call from one is refused.

## CM6. Zero-WASM single binary

`vibest mcp exec` runs in `vibestd`. The compiled server includes the pure JavaScript interpreter; it needs no separate
native library or WebAssembly file.

## CM7. `tools.vibest.experimental_generate_decisions`, off by default

`experimental.generate.decisions` (PRV3) is the one `POST` operation besides `experimental.mcp.read` that `codemode.vibest` can list. It is not in
the default allowlist, so a script reaches `tools.vibest.experimental_generate_decisions(request)` only after the user adds
`"experimental.generate.decisions"` to `codemode.vibest` in `~/.vibest/vibest.json`. Working means the tool
is absent without that entry and returns the decision result with it.

## CM8. Unknown `codemode.vibest` keys are reported

An entry in `codemode.vibest` that is not an operation CodeMode can offer is ignored, and reported: vibestd logs a
warning when it starts, `GET /api/experimental/codemode/declarations` returns it in `problems` (for the `vibest` server), and
`vibest doctor` shows it on a `CodeMode:` line with the list of valid keys. A comment or trailing comma in
`vibest.json` does not replace an explicit allowlist with the default. Declarations, a script, and automation validation all read that allowlist through one effect, so an edit is
visible to the next of those without a prior reload. An invalid `codemode` value keeps the last allowlist that decoded, and doctor names it. A
missing file uses the default allowlist. A file that cannot be read does not: the last allowlist stays, and doctor
names the read error. Working means `vibest doctor` names an unknown key and the valid ones.
