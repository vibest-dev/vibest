# HttpApi, Transport, and Naming

1. **Single Contract and Transport**: one `HttpApi.make("server")` (`effect/http-api`) in `@vibest/protocol` (OpenAPI spec at `packages/protocol/openapi.json`, regenerated via `pnpm --filter @vibest/protocol contract`, which also writes the Go client), served on `~/.vibest/vibest.sock` (`0600`) for all local CLI commands, `@vibest/client`, harness integrations (`claude`, `pi`, `agy`, `grok`), and `vibest connect` SSH tunnels, plus vibestd's TCP listener: the same API on a `vibest-token`-authenticated `127.0.0.1:<port>` for clients that can only speak HTTP over TCP, such as the herdr-app mods (`Origin` rejected with `403`; every endpoint served with the `Tcp` caller, so an endpoint that needs a session, a project or another vibestd refuses it by itself; `issue.list`, `issue.get`, `attention.list`, `attention.resolve`, `project.info`, `attention.reply` and `project.move` take the project as an optional `directory`, which only a user caller may give). Zero second Unix socket and zero custom JSON-RPC / NDJSON-RPC server. Clients are generated from the contract, never written by hand.
2. **One-Domain-One-File Decomposition**: `packages/protocol/src/groups/<domain>.ts` pairs 1:1 with `packages/server/src/handlers/<domain>.ts`. The groups: `server`, `project`, `session`, `inbox`, `hook`, `worktree`, `agent`, `harness`, `runtime`, `plugin`, `mcp`, `codemode`, `automation`, `integration`, `credential`, `secret`, `generate`, `issue`, `attention`, `subscription`, `machine`, `remote`, `event`, `watch`, `debug`.
3. **Naming Convention**:
   - Group `server.<domain>` (singular lowercase noun), endpoint `<domain>.<action>` (camelCase action, as OpenCode;
     `experimental.<domain>.<action>` under `/api/experimental/`), never versioned.
   - A path names the collection and the resource, never a verb that the method already says: `GET /api/<domain>` lists,
     `POST /api/<domain>` creates, `/api/<domain>/{<entity>Id}` is one resource, and an action on it is a kebab-case
     segment after it (`POST /api/session/{sessionId}/send`). A fixed segment never takes the place of a path parameter
     (MCP servers live under `/api/mcp/server/{server}`, so no server name collides with `/api/mcp/tool`).
   - An endpoint never changes the meaning of an existing field (input or output); a changed meaning gets a new endpoint name or a new field, so saved CodeMode scripts and other callers fail loudly instead of reading the old name wrongly.
   - Streaming: `HttpApiSchema.StreamSse({ data: Schema })` over `text/event-stream` with 15 s `: heartbeat\n\n` keepalive on long-lived fanout streams; volatile stream semantics where slow consumers fail rather than growing unbounded memory.
   - Guards, with no overlap: the oxlint `naming` group (`tools/oxlint/naming/`, on `packages/protocol/src` and
     `packages/schema/src`) refuses what the source shows as it is written: an `ID` suffix, a missing-entity error tag other
     than `<Entity>NotFound`, a verb segment in a path. `packages/protocol/test/openapi-patterns.test.ts` checks what only
     the whole contract shows: endpoint names, path parameters named after their entity, envelopes, a 404 tagged
     `<Entity>NotFound`, no retired spelling of section 4, and the group list of section 2.
4. **One Vocabulary**: one spelling per concept on the wire, in CLI JSON, in the plugin API and in database columns.

   | Concept                   | Spelling                                                                                                                                                                                                                                           | Notes                                                                                  |
   | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
   | identifier suffix         | `Id` (`sessionId`, `projectId`, `providerId`), never `ID`                                                                                                                                                                                          |                                                                                        |
   | session id                | `sessionId` in bodies and results, `{sessionId}` in paths                                                                                                                                                                                          | `session.run` and `session.launch` answer the same field                               |
   | session title             | `title`                                                                                                                                                                                                                                            | the `session` column is `title`                                                        |
   | the harness's own session | `harnessSessionId`                                                                                                                                                                                                                                 |                                                                                        |
   | execution                 | `executionId`                                                                                                                                                                                                                                      |                                                                                        |
   | execution start           | `allocated`                                                                                                                                                                                                                                        | the `execution` column is `allocated_at`                                               |
   | good end of an execution  | `succeeded`                                                                                                                                                                                                                                        | outcomes: `succeeded`, `failed`, `interrupted`, `lost`, `not_started`                  |
   | who acted                 | `by`                                                                                                                                                                                                                                               | an inbox message keeps `sender`                                                        |
   | session status            | `status` (the terminal observation) and `execution` (`{ executionId, outcome, summary, endedAt }`, `outcome` null while it runs)                                                                                                                   | no derived state string: `vibest list` prints the answer as it is                      |
   | path parameter            | named after its entity: `{sessionId}`, `{projectId}`, `{automationId}`, `{issueId}`, `{attentionId}`, `{integrationId}`, `{attemptId}`, `{credentialId}`; a resource named by its name: `{harness}`, `{machine}`, `{secret}`, `{server}`, `{tool}` | the segment before it is its collection (`/session/{sessionId}`, `/hook/{harness}`)    |
   | list result               | `{ data, cursor }` (`Page` in `packages/protocol/src/page.ts`), extra fields beside them when a list needs them (`session.list` `machines`, `agent.list` `invalid`)                                                                                | every read of many items, paginated or not; never a bare array, never `{ data }` alone |
   | single result             | the resource itself, bare                                                                                                                                                                                                                          | never wrapped in `{ data }`                                                            |
   | not found                 | `<Entity>NotFound` with status 404                                                                                                                                                                                                                 | never `NoSuch*`, `Unknown*` or `*NotFoundError`                                        |

   Exception for the stable calls: `server.ping` and `server.stop` are frozen ([protocol-versioning.md](protocol-versioning.md)
   4), so `server.stop` keeps the error list it had at protocol 35, with `NoSuchSession` (`{ id, message }`) under that
   name, through its own `StableCallerMiddleware`. The naming lint and the protocol test allow `NoSuchSession` there only.

   Exceptions, following OpenCode: three bodies are `@opencode/schema`'s own and keep its `ID` casing: `Model.Ref`
   (`providerID`), `Credential.Summary` (`integrationID`) and `Integration.Attempt` (`attemptID`). Stored facts keep the
   field names they were written with (`session.created` and `session.renamed` carry `name`; the execution end fact
   carries `conversation` and `execution`); the projector maps them to the columns above.

5. **Errors and Middleware**:
   - Every protocol error is a `Schema.TaggedError` with an explicit `{ httpApiStatus }` annotation.
6. **Two-Layer CLI**: the CLI has two layers, and a command is in exactly one of them.
   - **`vibest api <operationId>`** is the whole API from a terminal. It is generated from the contract: `pnpm --filter
     @vibest/protocol contract` writes the `Operations` table into `go/cli/endpoints.gen.go`, and nothing reads
     `openapi.json` at run time. It offers every operation the `access` table lets a `cli` or agent caller call (any
     kind but `remote`); one only `remote` may call is not offered. Path parameters and scalar body or query fields are
     flags in kebab case (`--session-id`), an array field is a repeated flag, nested values come from `--data '<json
     object>'`, which the flags override, and a string flag or `--data` takes `@path` or `-` (stdin). It prints the
     answer unchanged, one JSON line per event for a stream, and sends the same caller headers as every other command
     (`callerFromEnv`). A new operation needs no CLI code.
   - **Hand-written commands** exist only when they pass the admission test: the command makes more than one call, or it
     is a person's terminal flow (a prompt, a TTY, ssh, a browser login, a file on this machine to install or read), or it
     is the only way to do something (no operation does it). Each is listed in `go/cli/two_layer_test.go`: bare
     `vibest`; the session verbs `run`, `send`, `read`, `list`, `stop`, `interrupt` and `archive` (`x-cli` on their
     operations; `list` prints the `session.list` answer unchanged); `onboard`, `harness setup`; `machine add`,
     `update`, `login`; `auth login`, `logout`, `switch`; `secret set`, `import`; `skill ls`, `get` (skills ship in
     the binary); `update`; `server start`, `stop`, `restart`, `status`; `status`, `doctor`, `completion`; the hidden
     `connect`. Anything else is `vibest api`: a one-call command beside it is deleted, not kept as a shortcut.
   - No aliases and no old names: a rename removes the old spelling and leaves no guard for it.
   - Exit codes, the same for both layers (`vibest api --help` prints them): `0` the call succeeded; `1` the call failed
     (vibestd answered with an error, could not be reached or started, or an input file could not be read; stderr says
     why); `2` the command line is wrong (an unknown command, operation or flag, a value of the wrong type, a missing
     required field, `--data` that is not a JSON object). Only the hidden `server --foreground` exits `126` or `127`
     when vibestd cannot be run.
   - Tests in `go/cli/two_layer_test.go`: every operation a `cli` or agent caller may call is a `vibest api` command and
     no other is; the command tree is exactly the listed hand-written commands; `vibest list` and `vibest api
     session.list` send the same caller headers.
   - Human, prompt and JSON surfaces show the full session id (`ses_…`, OpenCode's `Identifier`), the same id on every machine; session commands take the id alone (never `<machine>/<id>` or `--machine`), and JSON carries it alongside `machine`. Session naming is in [agents-sessions.md](agents-sessions.md) 5.

Status: in force on `main` (PR #653 CLI short session IDs; PR #658 unified `HttpApi` over single `vibest.sock`; I-162 one vocabulary, protocol 36).
