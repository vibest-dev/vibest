# HttpApi, Transport, and Naming

1. **Single Contract and Transport**: one `HttpApi.make("server")` (`effect/http-api`) in `@vibest/protocol` (OpenAPI spec at `packages/protocol/openapi.json`, regenerated via `pnpm --filter @vibest/protocol contract`), served on `~/.vibest/vibest.sock` (`0600`) for all local CLI commands, `@vibest/client`, harness integrations (`claude`, `pi`, `cursor`, `agy`), and `vibest connect` SSH tunnels, plus the `vibest-token`-authenticated loopback `127.0.0.1:<port>` listener for local UI (`Origin` rejected with `403`, `UI_CALLS` gated). Zero second Unix socket and zero custom JSON-RPC / NDJSON-RPC server.
2. **One-Domain-One-File Decomposition**: `packages/protocol/src/groups/<domain>.ts` pairs 1:1 with `packages/server/src/handlers/<domain>.ts` (`server`, `project`, `session`, `inbox`, `hook`, `worktree`, `agent`, `harness`, `runtime`, `plugin`, `subscription`, `machine`, `remote`, `event`, `watch`).
3. **Naming Convention**:
   - Group identifier: `"server.<domain>"` (singular lowercase noun).
   - Endpoint identifier: `"<domain>.<action>"` (lowercase camelCase action when multi-word, e.g. `hook.executionEnd`, matching OpenCode); an endpoint under `/api/experimental/` is `"experimental.<domain>.<action>"` (e.g. `experimental.generate.decisions`), as OpenCode marks experimental routes.
   - URL path: `/api/<domain>` or `/api/<domain>/<action>` (kebab-case path segments, e.g. `/api/hook/:harness/execution-end`; never versioned `/v1/...`).
   - An endpoint never changes the meaning of an existing field (input or output); a changed meaning gets a new endpoint name or a new field, so saved CodeMode scripts and other callers fail loudly instead of reading the old name wrongly.
   - Streaming: `HttpApiSchema.StreamSse({ data: Schema })` over `text/event-stream` with 15 s `: heartbeat\n\n` keepalive on long-lived fanout streams; volatile stream semantics where slow consumers fail rather than growing unbounded memory.
4. **Errors and Middleware**:
   - Every protocol error is a `Schema.TaggedError` with an explicit `{ httpApiStatus }` annotation.
   - `SchemaErrorMiddleware` maps request decode failures (`Params`, `Headers`, `Query`, `Payload`) to `400 InvalidRequestError` and response encode failures (`Body`, `ResponseHeaders`) to `500 UnknownError`.
   - `defectResponseLayer` logs unexpected defects and returns `500 UnknownError` while preserving the failure cause on spans.
5. **CLI Verb and Identifier Convention**:
   - Top-level `vibest ls` and every resource listing subcommand use `ls` with no `list` alias (`vibest project ls`, `vibest issue ls`, `vibest attention ls`, `vibest harness ls`, `vibest agent ls`, `vibest mcp ls`, `vibest automation ls`, `vibest machine ls`, `vibest skill ls`). Deletion subcommands use canonical `remove` with `rm` as convenience alias (`vibest machine remove`, `vibest mcp remove`, `vibest automation remove`).
   - Human, prompt and JSON surfaces show the full session id (`ses_…`, OpenCode's `Identifier`) and accept `--machine <name>` (never `<machine>/<id>`); JSON carries it alongside `machine`.

Status: in force on `main` (PR #653 CLI short session IDs and `--machine`; PR #658 unified `HttpApi` over single `vibest.sock`).
