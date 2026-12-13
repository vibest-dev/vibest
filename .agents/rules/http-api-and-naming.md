# HttpApi, Transport, and Naming

1. **Single Contract and Transport**: one `HttpApi.make("server")` (`effect/http-api`) in `@vibest/protocol` (OpenAPI spec at `packages/protocol/openapi.json`, regenerated via `pnpm --filter @vibest/protocol contract`, which also writes the Go client), served on `~/.vibest/vibest.sock` (`0600`) for all local CLI commands, `@vibest/client`, harness integrations (`claude`, `pi`, `agy`, `grok`), and `vibest connect` SSH tunnels, plus vibestd's TCP listener: the same API on a `127.0.0.1:<port>` authenticated by `authorization: Bearer <token>` for clients that can only speak HTTP over TCP, such as the herdr-app mods (`Origin` rejected with `403`; every endpoint served with the `Tcp` caller, so an endpoint that needs a session, a project or another vibestd refuses it by itself; `issue.list`, `issue.get`, `attention.list`, `attention.resolve`, `project.current`, `experimental.attention.ui` and `project.move` take the project as an optional `directory`, which only a user caller may give). Zero second Unix socket and zero custom JSON-RPC / NDJSON-RPC server. Clients are generated from the contract, never written by hand. Every entity, every answer and every request body is defined once in packages/schema and built in packages/core; HTTP answers, stream events, CLI JSON and the plugin API return that definition unchanged, and packages/protocol holds only endpoints and envelopes.
2. **One-Domain-One-File Decomposition**: `packages/protocol/src/groups/<domain>.ts` pairs 1:1 with `packages/server/src/handlers/<domain>.ts`. The groups: `server`, `project`, `session`, `inbox`, `hook`, `worktree`, `agent`, `harness`, `runtime`, `plugin`, `mcp`, `codemode`, `automation`, `integration`, `credential`, `secret`, `generate`, `issue`, `attention`, `usage`, `environment`, `remote`, `event`, `debug`.
3. **Naming Convention**:
   - Group `server.<domain>` (singular lowercase noun), endpoint `<domain>.<action>` (camelCase action, as OpenCode;
     `experimental.<domain>.<action>` under `/api/experimental/`), never versioned.
   - A path names the collection and the resource, never a verb that the method already says: `GET /api/<domain>` lists,
     `POST /api/<domain>` creates, `/api/<domain>/{<entity>Id}` is one resource, and an action on it is a kebab-case
     segment after it (`POST /api/session/{sessionId}/send`). A fixed segment never takes the place of a path parameter
     (MCP servers live under `/api/mcp/server/{server}`, so no server name collides with `/api/mcp/tool`); the one
     exception, taken from OpenCode, is `GET /api/session/status` beside `GET /api/session/{sessionId}`.
   - An endpoint never changes the meaning of an existing field (input or output); a changed meaning gets a new endpoint name or a new field, so saved CodeMode scripts and other callers fail loudly instead of reading the old name wrongly.
   - Streaming: `HttpApiSchema.StreamSse({ data: Schema })` over `text/event-stream` with 15 s `: heartbeat\n\n` keepalive on long-lived fanout streams; volatile stream semantics where slow consumers fail rather than growing unbounded memory.
4. **One Vocabulary**: one spelling per concept on the wire, in CLI JSON, in the plugin API and in database columns.

   | Concept                   | Spelling                                                                                                                                                                                                                                                            | Notes                                                                                                                                                                                         |
   | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | identifier suffix         | `Id` (`sessionId`, `projectId`, `providerId`), never `ID`                                                                                                                                                                                                           |                                                                                                                                                                                               |
   | session id                | bare `sessionId` in bodies and results, `{sessionId}` in paths; a session reference is `{ environmentId, sessionId }` with both fields required                                                                                                                     | `session.run` and `session.launch` answer the same field                                                                                                                                      |
   | session title             | `title`                                                                                                                                                                                                                                                             | the `session` column is `title`                                                                                                                                                               |
   | the harness's own session | `harnessSessionId`                                                                                                                                                                                                                                                  |                                                                                                                                                                                               |
   | execution                 | `executionId`                                                                                                                                                                                                                                                       |                                                                                                                                                                                               |
   | execution start           | `allocated`                                                                                                                                                                                                                                                         | the `execution` column is `allocated_at`                                                                                                                                                      |
   | good end of an execution  | `succeeded`                                                                                                                                                                                                                                                         | outcomes: `succeeded`, `failed`, `interrupted`, `lost`, `not_started`                                                                                                                         |
   | who acted                 | `actor`: the user, session, plugin or vibest itself that did the action; a session is `{ type: "session", environmentId, sessionId, agent?, title? }`; its columns are `actor_<field>` (`actor_session_id`)                                                         | never `by`, `from`, `performedBy` or `<verb>By`, never `type: "agent"`; an inbox message keeps `sender` (`sender_<field>` columns) with the same value                                        |
   | session origin            | `origin` `{ environmentId, projectId, sessionId? }`: the environment, project and optional session a session was started for                                                                                                                                        | columns `origin_environment_id`, `origin_project_id`, `origin_session_id`                                                                                                                     |
   | session status            | `state` (the lifecycle core computes: `waiting`, `running`, `idle`, `stopped`, `archived`) and `execution` (`{ executionId, outcome, summary, endedAt }`, `outcome` null while it runs) on `SessionInfo`; `status` (the agent's observed status) on `SessionStatus` | `session.get` answers `{ session, reply }`; `session` names only a `SessionInfo`                                                                                                              |
   | path parameter            | named after its entity: `{sessionId}`, `{projectId}`, `{automationId}`, `{issueId}`, `{attentionId}`, `{environmentId}`, `{integrationId}`, `{attemptId}`, `{credentialId}`; a resource named by its name: `{harness}`, `{secret}`, `{server}`, `{tool}`            | the segment before it is its collection (`/session/{sessionId}`, `/hook/{harness}`)                                                                                                           |
   | list result               | `{ data, cursor }` (`Page` in `packages/protocol/src/page.ts`), extra fields beside them when a list needs them (`session.list` `environments`, `agent.list` `invalid`)                                                                                             | every read of many items, paginated or not; never a bare array, never `{ data }` alone; the one exception, taken from OpenCode, is `session.status`: a map from session id to `SessionStatus` |
   | single result             | the resource itself, bare                                                                                                                                                                                                                                           | never wrapped in `{ data }`                                                                                                                                                                   |
   | not found                 | `<Entity>NotFound` with status 404                                                                                                                                                                                                                                  | never `NoSuch*`, `Unknown*` or `*NotFoundError`                                                                                                                                               |

   The naming rules, each guarded by `packages/protocol/test/openapi-patterns.test.ts` (contract) or the `naming` group of
   `tools/oxlint` (source) where a tool can check it:

   - **R1 Environment.** An environment's identity is `environmentId` (a lowercase UUID v4). Its `name` is a display
     label, never a routing key. A session reference and a session actor carry the owning environment's id and the
     full session id. The optional `vibest-environment-id` header selects the destination of a forwarded call;
     `session.run` takes placement in the body instead. `remote` is not a field name except for the frozen
     `server.ping` answer. It names the calls between environments and OpenCode's MCP literal `type: "remote"`.
   - **R2 One field, one concept.** A field keeps one meaning across groups: `project` never names a path, `home` is only
     `VIBEST_HOME`, `from` is an edge source (or the old value of a change), `identity` is the normalized git remote of a
     repository, `origin` is only a session's origin, a note's text is `message`, shortened content is `truncated`.
   - **R3 A resource's own id** is `<entity>Id` everywhere, the resource object included (`ProjectRow.projectId`,
     `IssueInfo.issueId`); a resource named by its name carries it under the entity (`harness`, `agent`,
     `plugin`, `secret`, `server`). `id` is never a field.
   - **R4 Status.** A lifecycle enum is `status`; never `state` or `activity`, except `SessionInfo.state`, the session's
     lifecycle beside the agent's observed `status` in `SessionStatus`.
   - **R5 Discriminator.** A union body is discriminated by `type`, which says what kind of thing it is; a union of the
     ways something ended is discriminated by `outcome`, valued from the execution outcomes (`succeeded`, `failed`,
     `interrupted`, `lost`, `not_started`); `_tag` is only an error's tag.
   - **R6 Time and quantity.** An instant is `<event>At` in epoch milliseconds, input too; a duration is `<name>Ms` as a
     number, or a string that carries its unit; a count is `<noun>Count`.
   - **R7 Filters.** A boolean filter names what it adds (`archived`, `resolved`, `allProjects`); `all` only acts on
     every item (`attention.resolve`).
   - **R8 No abbreviations.** `query` not `q`, `directory` not `dir` or `cwd` (`workingDirectory` for a process's),
     `timeZone` not `tz`; a folder is `directory` in bodies and `_DIR` in the environment.
   - **R9 Error tags and fields.** No `Error` suffix, except `InvalidRequestError`, frozen on `server.ping` and
     `server.stop` (protocol-versioning rule 4). Shapes: `<Entity>NotFound`, `Invalid<Entity>`, `No<Entity>`,
     `<Entity><Action>Failed`, `<Entity><Action>Refused`, `<Entity>Unavailable`. A not-found error carries the missing
     entity under its path-parameter name and the valid choices as `known`. `reason` says why something is refused or
     unavailable; `error` is only a failure.
   - **R10 Enum values** are snake_case; PascalCase only for `_tag`.
   - **R11 Event types** are lowercase words separated by dots, `<aggregate>.<subject>.<past participle>`; the event
     stream uses the same grammar.
   - **R12 Create verbs.** `create` when vibest makes the thing, `add` when it registers something that exists elsewhere
     (environment, MCP server, project folder), `set` for PUT by name, `open` and `resolve` only for attention items; a
     read of the caller's own resource is `current`, never `info`.
   - **R13 CLI follows the contract.** A flag is the kebab-case of the contract field it fills; a CLI command name that
     differs from its operation says why in its help; positionals are lowercase; every list prints `{ data, cursor }`;
     JSON keeps contract objects whole.
   - **R14 Plugin hooks** are named `<subject>.<phase>` (`start.before`, `environment.connect.after`).
   - **R15 Environment.** An id variable ends `_ID`, a folder `_DIR` (`VIBEST_HOME` excepted), an executable `_PATH`;
     booleans are positive and read `1`/`0` through one parser.
   - **R16 Files.** A file's extension says its format; every `~/.vibest` name is declared in `Layout`.
   - **R17 Simple, direct, extensible.** A name is the plain word for the thing, one word where one will do; never a
     name taken from how the thing is implemented, drawn or stored, and never one that needs the code read to be
     understood. A field whose content can come in more than one kind is an object discriminated by `type` (R5), never
     a bare string or a boolean that would later have to change meaning: a new kind is a new member, and a client that
     does not know a `type` falls back to what it knows (an automation's `trigger` is `at`, `every`, `cron` or
     `event`; its `action` is `prompt` or `code`). A value that is one of several kinds is an enum, not a boolean.
     Nothing is added for an extension nobody has asked for; the shape only must not have to break when one comes.
     No tool can judge a name's plainness or foresee a second kind, so R17 is a review rule.

   Exception for the stable calls: `server.ping` and `server.stop` are frozen ([protocol-versioning.md](protocol-versioning.md)
   4), so `server.stop` keeps the error list it had at protocol 35, with `NoSuchSession` (`{ id, message }`) under that
   name, through its own `StableCallerMiddleware`. The naming lint and the protocol test allow `NoSuchSession` there only.

   Exceptions, following OpenCode: the bodies of `@opencode/schema` (`Model`, `Credential`, `Connection`, `Integration`,
   `Form`, `Generate`) are OpenCode's own and keep its names, `id` and `ID` casing included: `Model.Ref` (`providerID`),
   `Credential.Summary` (`integrationID`) and `Integration.Attempt` (`attemptID`). Stored facts written
   under an older name are read through the previous version of their event, which maps the old keys to these names.

5. **Errors and Middleware**:
   - An error's guide (`GuidedError` in `packages/schema/src/guided-error.ts`) says what happened and what is known
     about its side effects (nothing was done, it may have run, unknown); its action names the next safe step, and
     `actionBy` is `user` when only a person can take it (a sign-in in a browser, a typed password); no operation is
     reserved to the person, so an action that names a vibest command is the caller's. Never advise a workaround of a guard (clearing the caller's
     identity, retrying a write whose outcome is unknown).
   - A definite cause is a typed field the guide branches on, not a sentence written at the failure site.
6. **CLI Verb and Identifier Convention**:
   - Top-level `vibest ls` and every resource listing subcommand use `ls` with no `list` alias (`vibest project ls`, `vibest issue ls`, `vibest attention ls`, `vibest harness ls`, `vibest agent ls`, `vibest mcp ls`, `vibest automation ls`, `vibest environment ls`, `vibest skill ls`, `vibest auth ls`, `vibest secret ls`). Deletion subcommands use canonical `remove` with `rm` as convenience alias (`vibest environment remove`, `vibest mcp remove`, `vibest automation remove`, `vibest auth remove`, `vibest secret remove`).
   - Human, prompt and JSON surfaces show the full, bare session id (`ses_…`, OpenCode's `Identifier`). Use `--environment-id` to select another environment by UUID, never by name. In JSON, a cross-environment session reference is `{ environmentId, sessionId }`.
7. **`vibest api`**: its discovery lines come from the contract, so a group or operation whose one line is not enough to choose from gets a better description or summary in `packages/protocol/src/groups/*.ts`, never wording in the CLI.

Status: in force on `main` (PR #653 CLI short session IDs; PR #658 unified `HttpApi` over single `vibest.sock`; I-162 one vocabulary, protocol 36).
