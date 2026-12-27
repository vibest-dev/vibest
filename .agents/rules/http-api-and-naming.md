# HttpApi, Transport, and Naming

1. **One [HttpApi](../../packages/protocol/src/api.ts).** Local clients, harnesses and SSH tunnels share `${VIBEST_HOME}/vibest.sock` (`0600`); no second socket or custom RPC server. The [TCP listener](../../packages/server/src/tcp-listener.ts) serves the same API on `127.0.0.1` only, requires `Authorization: Bearer <token>` (the one of `vibestd.json`, on a request to 127.0.0.1 that no proxy passed on), rejects `Origin` with 403 and uses the `Tcp` caller with endpoint access checks; the one other caller it admits is the web UI's own page, by the `vibest_web_<port>` cookie `GET /auth/enter` sets for a one-time `web.open` ticket, with its `Host`, `Origin`, `Sec-Fetch-Site: same-origin` and `vibest-protocol` checked ([web.ts](../../packages/server/src/web.ts)). What Tailscale passes on has a door of its own ([tailnet-door.ts](../../packages/server/src/tailnet-door.ts), [DEV4](../../docs/features/device.md#dev4-what-gets-in)): the token of a signed-in phone, never a cookie. It also serves the web UI at the root, outside the API: `/auth/enter`, `/assets/*` and the page shell for every other `GET` outside `/api/*` and `/openapi.json`. Follow [caller and project identity rules](identity-context.md). Define entities, requests and answers once in `@vibest/schema`; core builds entities. Derive [public projections](../../packages/schema/src/session-public.ts) from domain schemas. Protocol owns endpoints and envelopes. Generate clients from the contract, never by hand: [TypeScript](../../packages/client/src/client.ts) uses `HttpApiClient`; `pnpm --filter @vibest/protocol contract` regenerates [OpenAPI and Go](../../packages/protocol/script/contract.ts).
2. **One-Domain-One-File Decomposition**: `packages/protocol/src/groups/<domain>.ts` pairs 1:1 with `packages/server/src/handlers/<domain>.ts`. The groups: `server`, `project`, `session`, `inbox`, `hook`, `worktree`, `agent`, `harness`, `runtime`, `plugin`, `mcp`, `codemode`, `command`, `automation`, `workflow`, `integration`, `credential`, `secret`, `generate`, `issue`, `attention`, `usage`, `environment`, `remote`, `device`, `event`, `debug`, `web`, `fs`, `vcs`.
3. **Naming Convention**:
   - Group `server.<domain>` (singular lowercase noun), endpoint `<domain>.<action>` or, for what a resource holds,
     `<domain>.<resource>.<action>` (camelCase action, as OpenCode; `experimental.` before it under
     `/api/experimental/`), never versioned.
   - A path names the collection and the resource, never a verb that the method already says: `GET /api/<domain>` lists,
     `POST /api/<domain>` creates, `/api/<domain>/{<entity>Id}` is one resource, and an action on it is a kebab-case
     segment after it (`POST /api/session/{sessionId}/send`). A fixed segment never takes the place of a path parameter
     (MCP servers live under `/api/mcp/server/{server}`, so no server name collides with `/api/mcp/tool`); the one
     exception, taken from OpenCode, is `GET /api/session/status` beside `GET /api/session/{sessionId}`.
   - An endpoint never changes the meaning of an existing field (input or output); a changed meaning gets a new endpoint name or a new field, so saved CodeMode scripts and other callers fail loudly instead of reading the old name wrongly.
   - Streaming: `HttpApiSchema.StreamSse({ data: Schema })` over `text/event-stream` with 15 s `: heartbeat\n\n` keepalive on long-lived fanout streams; volatile stream semantics where slow consumers fail rather than growing unbounded memory.
4. **One Vocabulary**: one spelling per concept on the wire, in CLI JSON, in the plugin API and in database columns.

   | Concept                        | Spelling                                                                                                                                                                                                                                                                                                                           | Notes                                                                                                                                                                                         |
   | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | identifier suffix              | `Id` (`sessionId`, `projectId`, `providerId`), never `ID`                                                                                                                                                                                                                                                                          |                                                                                                                                                                                               |
   | session id                     | bare `sessionId` in bodies and results, `{sessionId}` in paths; a session reference is `{ environmentId, sessionId }` with both fields required                                                                                                                                                                                    | `session.run` and `session.launch` answer the same field                                                                                                                                      |
   | session title                  | `title`                                                                                                                                                                                                                                                                                                                            | the `session` column is `title`                                                                                                                                                               |
   | the harness's own session      | `harnessSessionId`                                                                                                                                                                                                                                                                                                                 |                                                                                                                                                                                               |
   | execution                      | `executionId`                                                                                                                                                                                                                                                                                                                      |                                                                                                                                                                                               |
   | execution allocation and start | `allocated` and `started` are separate facts                                                                                                                                                                                                                                                                                       | `allocated_at` is required; `started_at` is nullable                                                                                                                                          |
   | good end of an execution       | `completed`                                                                                                                                                                                                                                                                                                                        | outcomes: `completed`, `failed`, `interrupted`, `lost`, `not_started`                                                                                                                         |
   | who acted                      | `actor`: the user, session, plugin or vibest itself that did the action; a session is `{ type: "session", environmentId, sessionId, agent?, title? }`; its columns are `actor_<field>` (`actor_session_id`)                                                                                                                        | never `by`, `from`, `performedBy` or `<verb>By`, never `type: "agent"`; an inbox message keeps `sender` (`sender_<field>` columns) with the same value                                        |
   | session origin                 | `origin` `{ environmentId, projectId, sessionId? }`: the environment, project and optional session a session was started for                                                                                                                                                                                                       | columns `origin_environment_id`, `origin_project_id`, `origin_session_id`                                                                                                                     |
   | session status                 | `state` (the lifecycle core computes: `queued`, `running`, `open`, `stopped`, `archived`) and `execution` (`{ executionId, outcome, summary, endedAt }`, `outcome` null while it runs) on `SessionInfo`; `status` (the agent's observed status) on `SessionStatus`                                                                 | `session.get` answers `{ session, reply }`; `session` names only a `SessionInfo`                                                                                                              |
   | path parameter                 | named after its entity: `{sessionId}`, `{projectId}`, `{automationId}`, `{workflowRunId}`, `{issueId}`, `{attentionId}`, `{messageId}`, `{requestId}`, `{inboxId}`, `{formId}`, `{environmentId}`, `{integrationId}`, `{attemptId}`, `{credentialId}`; a resource named by its name: `{harness}`, `{secret}`, `{server}`, `{tool}` | the segment before it is its collection (`/session/{sessionId}`, `/hook/{harness}`)                                                                                                           |
   | list result                    | `{ data, cursor }` (`Page` in `packages/protocol/src/page.ts`), extra fields beside them when a list needs them (`session.list` `environments`, `agent.list` `invalid`)                                                                                                                                                            | every read of many items, paginated or not; never a bare array, never `{ data }` alone; the one exception, taken from OpenCode, is `session.status`: a map from session id to `SessionStatus` |
   | single result                  | the resource itself, bare                                                                                                                                                                                                                                                                                                          | never wrapped in `{ data }`                                                                                                                                                                   |
   | not found                      | `<Entity>NotFound` with status 404                                                                                                                                                                                                                                                                                                 | never `NoSuch*`, `Unknown*` or `*NotFoundError`                                                                                                                                               |

   The naming rules, each guarded by `packages/protocol/test/openapi-patterns.test.ts` (contract) or the `naming` group of
   `tools/oxlint` (source) where a tool can check it:

   - **R1 Environment.** An environment's identity is `environmentId` (a lowercase UUID v4). Its `name` is a display
     label, never a routing key; the CLI may resolve a name to the id first. A session reference and a session actor carry the owning environment's id and the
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
     (environment, MCP server, project folder), `set` for PUT by name, `open` and `resolve` only for attention items (and `web.open`, which opens the web UI); a
     read of the caller's own resource is `current`, never `info`.
   - **R13 CLI follows the contract.** A flag is the kebab-case of the contract field it fills, except that outside `vibest api`
     `environmentId` is `--environment`, because it also takes a name; a CLI command name that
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

   Preserve the [frozen contracts](protocol-versioning.md) of `server.ping`, `server.stop` and `server.upgrade`. Only `server.stop` and
   `server.upgrade` keep `NoSuchSession` (`{ id, message }`) through `StableCallerMiddleware`.

   Exceptions, following OpenCode: the bodies of `@opencode/schema` (`Model`, `Credential`, `Connection`, `Integration`,
   `Form`, `Generate`) are OpenCode's own and keep its names, `id` and `ID` casing included: `Model.Ref` (`providerID`),
   `Credential.Summary` (`integrationID`) and `Integration.Attempt` (`attemptID`). The conversation of a session
   (`experimental.session.*`, `experimental.command.list`) has OpenCode's names too, `id`, `time` and an answer of one
   item in `{ data }` included; the test lists its schemas (`NAMED_AS_IN_OPENCODE`). The input and output of a harness's own
   tools (`packages/schema/src/harness-tools.ts`) keep the harness's names. Stored facts written
   under an older name are read through the previous version of their event, which maps the old keys to these names.

5. **Errors and Middleware**:
   - An error's guide (`GuidedError` in `packages/schema/src/guided-error.ts`) says what happened and what is known
     about its side effects (nothing was done, it may have run, unknown); its action names the next safe step, and
     `actionBy` is `user` when only a person can take it (a sign-in in a browser, a typed password, inviting or revoking an environment, which
     decide who controls the machine); any other action that names a vibest command is the caller's. Never advise a workaround of a guard (clearing the caller's
     identity, retrying a write whose outcome is unknown).
   - A definite cause is a typed field the guide branches on, not a sentence written at the failure site.
6. **CLI Verb and Identifier Convention**:
   - Use `ls` for top-level and resource listings, never `list` as an alias. Use `remove` for deletion, with `rm` as its alias.
   - For session ids and addressing, follow [agents-sessions.md §4](agents-sessions.md).
7. **`vibest api`**: its discovery lines come from the contract, so a group or operation whose one line is not enough to choose from gets a better description or summary in `packages/protocol/src/groups/*.ts`, never wording in the CLI.
