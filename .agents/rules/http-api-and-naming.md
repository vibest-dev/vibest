# HttpApi, Transport, and Naming

1. **Single Contract and Transport**: one `HttpApi.make("server")` (`effect/http-api`) in `@vibest/protocol` (OpenAPI spec at `packages/protocol/openapi.json`, regenerated via `pnpm --filter @vibest/protocol contract`, which also writes the Go client), served on `~/.vibest/vibest.sock` (`0600`) for all local CLI commands, `@vibest/client`, harness integrations (`claude`, `pi`, `agy`, `grok`), and `vibest connect` SSH tunnels, plus the `vibest-token`-authenticated loopback `127.0.0.1:<port>` listener for local UI (`Origin` rejected with `403`; every endpoint served with the `Ui` caller, so an endpoint that needs a session, a project or another vibestd refuses it by itself; `issue.list`, `issue.get`, `attention.list`, `attention.resolve`, `project.info`, `attention.reply` and `project.move` take the project as an optional `directory`, which only a user caller may give). Zero second Unix socket and zero custom JSON-RPC / NDJSON-RPC server. Clients are generated from the contract, never written by hand.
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

   | Concept                   | Spelling                                                                                                                                                                                                                                           | Notes                                                                                                                             |
   | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
   | identifier suffix         | `Id` (`sessionId`, `projectId`, `providerId`), never `ID`                                                                                                                                                                                          |                                                                                                                                   |
   | session id                | `sessionId` in bodies and results, `{sessionId}` in paths                                                                                                                                                                                          | `session.run` and `session.launch` answer the same field                                                                          |
   | session title             | `title`                                                                                                                                                                                                                                            | the `session` column is `title`                                                                                                   |
   | the harness's own session | `harnessSessionId`                                                                                                                                                                                                                                 |                                                                                                                                   |
   | execution                 | `executionId`                                                                                                                                                                                                                                      |                                                                                                                                   |
   | execution start           | `allocated`                                                                                                                                                                                                                                        | the `execution` column is `allocated_at`                                                                                          |
   | good end of an execution  | `succeeded`                                                                                                                                                                                                                                        | outcomes: `succeeded`, `failed`, `interrupted`, `lost`, `not_started`                                                             |
   | who acted                 | `by`                                                                                                                                                                                                                                               | an inbox message keeps `sender`                                                                                                   |
   | session status            | `status` (the terminal observation) and `execution` (`{ executionId, outcome, summary, endedAt }`, `outcome` null while it runs)                                                                                                                   | the human state strings (`running`, `idle`, `waiting for a slot`, `stopped`, `archived`) are CLI presentation, derived by the CLI |
   | path parameter            | named after its entity: `{sessionId}`, `{projectId}`, `{automationId}`, `{issueId}`, `{attentionId}`, `{integrationId}`, `{attemptId}`, `{credentialId}`; a resource named by its name: `{harness}`, `{machine}`, `{secret}`, `{server}`, `{tool}` | the segment before it is its collection (`/session/{sessionId}`, `/hook/{harness}`)                                               |
   | list result               | `{ data, cursor }` (`Page` in `packages/protocol/src/page.ts`), extra fields beside them when a list needs them (`session.list` `machines`, `agent.list` `invalid`)                                                                                | every read of many items, paginated or not; never a bare array, never `{ data }` alone                                            |
   | single result             | the resource itself, bare                                                                                                                                                                                                                          | never wrapped in `{ data }`                                                                                                       |
   | not found                 | `<Entity>NotFound` with status 404                                                                                                                                                                                                                 | never `NoSuch*`, `Unknown*` or `*NotFoundError`                                                                                   |

   Exceptions, following OpenCode: three bodies are `@opencode/schema`'s own and keep its `ID` casing: `Model.Ref`
   (`providerID`), `Credential.Summary` (`integrationID`) and `Integration.Attempt` (`attemptID`). Stored facts keep the
   field names they were written with (`session.created` and `session.renamed` carry `name`; the execution end fact
   carries `conversation` and `execution`); the projector maps them to the columns above.

5. **Errors and Middleware**:
   - Every protocol error is a `Schema.TaggedError` with an explicit `{ httpApiStatus }` annotation.
6. **CLI Contract** (owner, 2026-12-09; OpenCode's `opencode api` precedent): the CLI is the HTTP operation, spelled for a shell.
   - **Command name.** A command that is one operation is `vibest <resource> <operation>`, both taken from its operationId
     in kebab case: `issue.list` is `vibest issue list`, `automation.runNow` is `vibest automation run-now`,
     `debug.heapDump` is `vibest debug heap-dump`, `codemode.execute` is `vibest codemode execute`. No aliases. A
     listing is `list`, a removal `remove`. Internal operations (hooks, inbox, remote, watch, event, server) are not
     commands.
   - **The session exception.** Session operations are top-level verbs named after the operation, with no `session`
     group: `vibest run`, `send`, `read`, `interrupt`, `stop`, `handoff`, `archive`, `link`, `unlink`, `list`
     (`session.list`) and `get` (`session.get`).
   - **Arguments.** Path parameters are positional, in route order, labelled by the parameter (`<sessionId>`). Query and
     body fields are flags spelled as the field in kebab case (`keepWorktree` is `--keep-worktree`, `runtimeSession` is
     `--runtime-session`, `sessionId` is `--session-id`); an array is the same plural flag repeated (`--sessions`,
     `--files`); a nested field is its path joined by `-` (`to.sessionId` is `--to-session-id`), or the object
     itself as one JSON flag. One flag per field, never a second flag for one value. A command may take its one primary
     value positionally (the message of `send`, the prompt of `run`, the title of `issue create`), as its help says.
     The project, the caller, `--machine` (which machine answers), request ids, stdin and file input, and secret prompts
     are transport, not fields.
   - **Output.** stdout of an operation command is the success response's JSON unchanged: the envelope, nulls and cursor
     included, nothing renamed, added, dropped or flattened; nothing at all for no content. A failure exits non-zero
     with the API's error tag and message on stderr. A selector of another operation is its own command, never a flag
     (`vibest mcp events <server>`, `vibest secret reveal <secret>`).
   - **Workflows** are the documented exceptions, which print what a person needs: bare `vibest`, `read` (the
     terminal's text), `auth` and `login`, `harness setup`, `machine add`, `machine update` and `machine login`,
     `project clone`, `secret has` and `secret import`, `server start`, `stop`, `status` and
     `restart`, `skill list` and `skill get`, `update`, `onboard`, `doctor`, `status`, `completion` and `connect`.
   - Human, prompt and JSON surfaces show the full session id (`ses_…`, OpenCode's `Identifier`), the same id on every
     machine; session commands take the id alone (never `<machine>/<id>` or `--machine`), and JSON carries it alongside
     `machine`. Session naming is in [agents-sessions.md](agents-sessions.md) 5.

Status: in force on `main` (PR #653 CLI short session IDs; PR #658 unified `HttpApi` over single `vibest.sock`; I-162 one vocabulary, protocol 36).
