# vibestd HTTP API contract

What a client outside this TypeScript workspace (for example `apps/desktop`) builds against. Generated from `VibestApi`;
never edit by hand.

- `openapi.json`: a plain OpenAPI 3.1 document of every endpoint, request/response schema, and error (`ProtocolRejected`,
  `InvalidCaller`, `SessionNotFound`, `ServerStopping`, etc.), the same document vibestd serves at `GET /openapi.json`.
  `info.version` is `PROTOCOL` and `info.x-vibest-generation` is `GENERATION`. Each operation declares the request
  headers it reads as header parameters (`vibest-protocol` required where vibestd checks it; `server.ping`,
  `server.stop`, `server.upgrade` and `hook.executionEnd` are the exceptions), who may call it in `x-vibest-access` and, for an operation
  that is never sent to another environment, `x-vibest-here`. The `bearer` scheme stays optional: the Unix socket does not
  use it, and the TCP listener requires the token (`401 Unauthorized`). `info.description` names the other conditional
  failures (`403 Forbidden`, `503 ServerStopping`, `404 EnvironmentNotFound`, local `EnvironmentIncompatible` preflight versus
  peer `409 ProtocolRejected`, `EnvironmentUnavailable`). A buffered JSON 200 may take an optional `prefer` header;
  `return=minimal` can answer with the `Spilled` component instead of the success schema, which itself is unchanged;
  `prefer` is not forwarded and the spill is written on the caller after localization. `server.ping`, `server.stop`
  and `server.upgrade` are unchanged. `vibest-directory` is raw UTF-8.
  Regenerate with `pnpm --filter @vibest/protocol contract`.
- Wire: HTTP/1.1 over `~/.vibest/vibest.sock` (`0600`) and vibestd's TCP listener (`127.0.0.1:<port>` with `authorization: Bearer <token>`).
  Streaming endpoints (`GET /api/event`, `GET /api/remote/outbox`, `GET /api/inbox/subscribe`,
  `POST /api/project/clone`) use Server-Sent Events (`text/event-stream`).

`event.subscribe` (`GET /api/event`): one live stream. Every item is `{ eventId, createdAt, environmentId, type,
durable?, data }`; `?types=` keeps only the named types (`server.connected` always comes). The first is
`server.connected`, which carries only `{ stream }`, this stream's id. After it come rows as they commit
(`project.updated`, `project.removed`, `session.updated`, `session.removed`, `session.status`, `environment.updated`,
`harness.updated`, `issue.updated`, `attention.updated`, `automation.updated`, `automation.removed`) and the public stored facts (`durable` set). A client reads the current state from the list endpoints
(`project.list`, `session.list`, `session.status`: every session's status in one map, `environment.list`, `harness.list`,
`issue.list`, `attention.list`, `automation.list`)
once `server.connected` arrives, keeps the events that arrive while a read is in flight and applies them after its
answer, in order, so an older row from a read never replaces a newer one from the stream. A row that needs git or a harness's
CLI (`project.updated`, `project.removed`, `harness.updated`) follows when that has answered; rows about one session, project or
harness keep their order. `session.status` carries the git state read last, and comes again when git answers something else. Each connected environment's events
follow with its `environmentId`, starting with its own `server.connected`: the signal to read that environment's lists through the
local vibestd with the `vibest-environment-id` header. When the client stops reading, the stream fails with `EventDeliveryFailed`
instead of buffering without bound; on that or any other end, subscribe again and read again. One session's stored facts are read a page at a time with
`GET /api/experimental/session/{sessionId}/log?after=<seq>`.

`session.status` is `idle`, `working`, `blocked` or `unknown`. A project row carries no activity: its sessions rank blocked, then working, else idle.
A `Project` comes again whenever one of its sessions changes. Show these as they are. Whether a person has looked at a
finished turn is the client's own state; vibestd does not keep it.

`Harnesses.List` (`open`, payload `{provider?}`): one entry per harness the loaded plugins provide, `{harness, binary, problem, models}`. `problem` is null when vibestd can
start that harness, else the reason to show; `models` (empty with a problem) are `{provider, model, name, default}`,
provider null meaning the harness's default provider and `default` the model it runs when none is given. A start
passes the chosen `harness`, `provider` and `model` to `vibest` unchanged. With `provider`, only that provider's
models are listed, and a harness that refuses the provider or lists none for it gives that as its `problem`.

`agent.list` (`GET /api/agent`, `open`; another environment's through the `vibest-environment-id` header): the agent definitions sessions can run as, `{data, cursor, invalid}`. Each agent is
`{id, description, plugin, harness?, provider?, model?, system}`: `plugin` is the id of the plugin that added it
(`vibest.agent-files` for a file in `~/.vibest/agents`), the launch fields are what a start without them uses, and
`system` is the full definition prompt. `invalid` lists `{id, source, error, plugin}` for each definition a plugin
could not register; `source` is where it came from, such as the file path.

`Integration.Guard` (`open`) `{harness, agent, input}`: a harness's pre-tool hook input, judged by the guard rules of
`agent` in vibestd. `answer` is what the harness's hook prints (its own JSON shape), or for a harness without one the
reason the call is refused; no `answer` means the call is allowed.
