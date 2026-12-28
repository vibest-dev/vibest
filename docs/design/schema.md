# Schema

Status: vibestd keeps an append-only log of facts (the `event` table) and an operational read model projected from it, in one SQLite
file, `vibest.db`. Events are defined with `Event.durable` and `Event.ephemeral` (`packages/schema/src/event.ts` and domain
modules `project-event.ts`, `session-event.ts`, `process-event.ts`, `environment-event.ts`, plus the durable manifest in
`durable-event-manifest.ts`); `packages/core/src/bus.ts` appends durable facts and the projectors of
`packages/core/src/project/projector.ts`, `session/projector.ts`, `remote/projector.ts`, `issue/projector.ts` and `attention/projector.ts`, each registered with
`bus.project`, turn each into its read-model rows; a replay reaching a fact type with no registered projector fails. The domain stores
(`ProjectStore`, `SessionStore`, `InboxStore`, `RemoteStore`, `IssueStore`, `AttentionStore`, built on top of `packages/core/src/database/database.ts`) answer their callers from the read model and change nothing but by
appending facts.

- `event`: the log. Each row is one durable fact of one aggregate: `id` (`evt_` and an ascending OpenCode `Identifier`, minted by the Bus),
  `aggregate_id` (read from the payload field named by `durable.aggregate`), `seq` (monotonically allocated per
  `aggregate_id` via `event_sequence`), `created` (epoch ms), `type` (versioned string `name.version`, e.g.
  `session.created.1`), and `data`, the fact's fields as JSON, written once. `position` is the file's local order of all
  rows; only the bus reads it (to replay, to copy the log, and as the order `Events` reads the whole log in), and no fact
  or read-model row stores it (oxlint rule `vibest/event-reads`).
- `event_sequence`: per-aggregate sequence counter (`aggregate_id`, `seq`) used to allocate `event.seq`.
- Aggregates: a `session` (`sessionId`: every `session.*` and `process.*` fact, including `session.execution.*` and
  `session.inbox.*`), a `project` (`projectId`: `project.*`), and a peer (`environmentId`: new `environment.*`
  and `remote.*` facts, including `remote.outbox.*`). Historical facts retain their original aggregate keys. The aggregate field is defined by
  `durable: { aggregate: "<field>", version: <n> }` on `Event.durable`.
- `kv`: `event_log` identifies the ledger. The separate `environment_id` pins the owning environment’s UUID.
  `tailscale_https_port` and `tailscale_target` are the phones' address ([Devices](#devices)).
- `migration`: the ids of the incremental schema migrations applied to this file.
- The read model, one purpose per table: `project`, `project_repository`, `session`, `session_edge`, `unresolved_edge`, `process` (one harness
  run of a session), `execution` (one input a session handled until it ended), `inbox` (text for a session, and whether it
  was delivered), `environment` (saved destinations), `guest` (environments an
  invite code lets connect here), `remote` (incoming peers), `outbox` (return messages and notices), `issue`, `attention`.

## Rules

- Record only facts vibest alone knows and cannot read back later: decisions, events it saw, inputs, times. Read
  git, files, the runtime and the configuration when they are needed.
- Every change except to the operational tables `automation` ([AUTO4](../features/automation.md)), `workflow_run` and
  `workflow_step` ([Workflows](#workflows)) and `device` ([Devices](#devices)) is a fact appended to the `event` log.
  A stored fact is never rewritten or deleted (triggers `event_no_update` and `event_no_delete`); it keeps the version
  it was written with and is read through its historical definition or a `previous` decoder. The tables are the
  working state: a migration changes them directly, and they are never rebuilt from the log, at open or by a migration.
  `Bus.rebuild` and `equalToReplay` are test tools that check a replay of the log equals the tables. Only the
  projectors write the read model (oxlint rule `vibest/projector-writes`), and no query reads into a fact's payload
  (oxlint rule `vibest/no-payload-sql`).
- `--env` values are never stored: not in the database, logs or telemetry. They reach the terminal only when it
  opens, so they last for that harness run: a restart, a resume or a handoff opens a new terminal and starts without them.
- Each database holds the sessions, processes and terminals owned here. References to sessions elsewhere carry
  both IDs; the owning environment stores the session itself ([Multiple environments](multi-environment.md)).
  No worktree table: a session records its directory. A directory under `~/.vibest/worktrees` or the `worktree.directory` parent set in vibest.json is one vibest made; a name is reserved by
  an atomic `mkdir`. It can be removed when no other live session uses the same directory, then after the lsof and git
  checks.
- Replies and messages reach the database through vibestd, never through files.
- Engine telemetry (lock waits, retries, hook timings) goes to logs and OpenTelemetry, not the event log.
- Leases, running work and per-session locks are memory only (see Memory).
- An agent's prompt comes from its agent definition in configuration (which may also choose a harness and model, and
  filter the configured MCP servers), not from the database; whom a session may message is its `session_edge` links. A routing decision is not recorded separately: it is the recipient of the notice or send row.
- Times are epoch milliseconds.
- Ids follow OpenCode's `Identifier` (packages/schema/src/identifier.ts): a three-letter prefix, `_`, 12 hex digits of
  `time * 0x1000 + counter` (inverted for descending ids) and 14 random base62 characters. Sessions are `ses_`
  (descending, so the newest sorts first), events `evt_`, automations `aut_`, projects `prj_`, issues `iss_`, attention items `att_`, workflow runs `wfr_`, workflow steps `wfs_` (ascending) and devices `dev_` (descending). People and JSON see the
  full session id; every command that takes one takes it or a unique prefix that starts with `ses_`. A project is still found by its directory,
  not by OpenCode's grouping by git remote.

## Projects

A Project is found by realpath, never by a remote or a key. `projectRoot` of the working directory is a main checkout,
or the parent directory of a multi-repository project (a plain directory whose direct children are repositories). The
project is the one whose `directory` is that realpath, else the one with a repository at that path (a repository of
a multi-repository project belongs to it). Outside Git it is the project whose `directory` is that realpath or the
nearest unarchived one above it, never the home folder. Such a folder project has no `project_repository` row, which is all that
marks it. Not found: a new project, with an id that never changes. Two clones of one
remote are two projects. A repository's `url` is `remote.origin.url` as git prints it, refreshed on every resolve; nothing matches by it. Opening a directory
with no project makes a new project, always, except the home folder and `/`, which are refused. A checkout that moved is moved only by the user's command
`vibest project move <old-directory>`, run inside it: the project recorded at the old directory (which must no longer
exist, with no project recorded here) continues here (`ProjectMoved`: its id kept, its session directories rewritten,
vibest's own worktrees repaired; for the user's worktrees it prints `git worktree repair`). Its
folder is `projects/<project id>/` under `VIBEST_HOME` (preferences.md, notes.md, memory/, artifacts/). `vibest ls` and the other
read-only lookups never create one.

vibest's own worktrees are repaired before the move is recorded: a stop in between leaves the project where it was, so
running `vibest project move` again repairs again (nothing left to do) before it records the move. Only worktrees under
`~/.vibest/worktrees` or the `worktree.directory` parent are repaired (their `.git` file pointed at the new place, as `git worktree repair` would);
git's own repair would rewrite every worktree of the repository, the user's included.

A project is archived softly (`project.archived`, `archived_at` set), never deleted: by `vibest project archive`, or by
vibestd once at start for a project whose directory is gone while its parent directory still exists (an unmounted volume
is left alone) and that has no live session. Archiving pauses the project's active automations and archives any exited
unarchived sessions first (saving changes as in [S6](../features/sessions.md#s6-archiving)); without `--force` a live session refuses it, while
`--force` archives live sessions too. The refusal keeps its message and carries `reason`: the live session ids, or the one session whose archive failed. `reason` may be absent, so a newer caller still reads a refusal from an older peer of the same generation. The project's directory and `projects/<project id>/` are never touched. An archived project leaves the project list
and Watch (`ProjectRemoved`). Starting a session there (`vibest`, `vibest run`), `vibest project add`, creating an issue, or opening an attention item records `project.unarchived`, as does `vibest project move`. A read does not. Its paused automations stay paused.

Agents read and write the project folder with their own file tools; vibestd only names its paths and searches its
text. Search reads every file per query; an index is the next step once a project folder grows past a few hundred
files. The system prompt loads the curated index `memory/MEMORY.md` (trimmed and capped at 100 lines and 8,000 bytes
on a line boundary, with an explicit warning when truncated to compact under 70 lines) rather than enumerating
`memory/*.md`; topic files in `memory/` are read and searched on demand with file tools, and saving or updating a memory maintains both `memory/<name>.md`
and its one-line entry in `memory/MEMORY.md` (updating or removing stale entries instead of only appending). When
`memory/MEMORY.md` does not exist yet and `.md` files exist in `memory/`, vibest bootstraps `memory/MEMORY.md`
once, sorted by `mtime` descending (deterministic tie-breaker by path), stopping at 70 lines and 5,600 bytes with each
line built from the file's frontmatter `description` (one `description:` line, not a folded YAML block) or first
non-empty line and clipped to 150 characters.

## DDL

The DDL is `packages/core/src/database/schema.sql.ts` (`sqlite3 <catalog> .schema` prints it from a catalog). What a
column name does not say:

- `event` is the append-only log: `position` is this file's order, never reused and read only by the Bus; `id` is
  `evt_` + an ascending Identifier minted by the Bus; `seq` counts 1, 2, … within the aggregate; `type` is the
  versioned `<name>.<version>` (`session.created.1`).
- `project.directory` is the realpath of the project root, null when imported with none known.
  `project_repository.url` is `remote.origin.url` as git prints it; the repository identity is its normalized form, computed when matching and never stored.
- `session.parent_session_id` names a local creator. For work started elsewhere, `origin_environment_id`,
  `origin_project_id` and `origin_session_id` name that origin. A user-opened root has neither a parent nor a remote
  origin. `ended_at` is set when the session is archived.
  Its latest execution is its highest execution id.
- `session_edge` identifies each endpoint by both environment and session ID, including local endpoints. Unproven
  historical edges are held separately in `unresolved_edge` and grant no permission.
- `process.routing` is the plugins' decision record; `terminal` is null until placed; `harness_session_id` is the one
  it resumes, then the one it reports.
- `execution` ids are allocated per session before start evidence: `started_at` is null until then and on an end-only
  row, `typed` is input typed into the pane (none for a delivery), `outcome` null is unknown or live, `owner` 1 marks
  the session's active execution.
- `inbox.about_session_id` is the session a notice is about; `transfer_id` the sender's item id of a cross-environment
  transfer; `sender_execution_id` a local agent send's open execution; `delivery` `steer` marks a row `vibest send --steer`
  queued, `queue` every other row; `text` is the message. The `inbox_status` index is full on purpose: a
  partial `IN (...)` index is not used for `status = 'pending'`.
- `attention.session_id` is the session that asked (its answer goes there); null is the user's own item.

`environment`, `guest`, `remote` and `outbox` are in [multi-environment.md](multi-environment.md). The only foreign key is `event.aggregate_id` (to `event_sequence`), and there are no other
triggers: the projectors keep the read model whole, and one live process and one open execution per session are
checked where a fact is projected, the first by the projector of `process.started` (a handoff may start its candidate
beside the old process), the second by the unique index `execution_open`, so a fact that would break them fails its
transaction.

The session's `harness`, `provider`, `model` and `runtime` are its current choice, projected from
`session.created`: what the session runs, even before its first process.

## Issues and attention

Both are project facts (aggregate: the project id).
`project.issue.created` takes the next number in the project; `project.issue.updated` carries only the fields that
changed. `issue.sessions` exposes only full `{ environmentId, sessionId }` references. Unresolved historical entries
stay in the stored JSON, not in the public list. Issues sort by number; there is no manual order. An attention item is opened by
`project.attention.opened`; every open is its own item, so a session may have several open. The opened event
carries the item's `ui` (`{ type: "a2ui", source }`, from version 3; earlier versions decode with none), projected into `ui_type` and `ui_source`; the
source is never compiled again from the log, and `resolved` clears both columns. `project.attention.resolved` closes an item with a reason, in the same transaction as its cause: `replied` (`vibest attention resolve <id> <message>`
answers it), `session_archived` (its session is archived), `withdrawn` (its own agent closes it by id without a message) or `dismissed` (anyone else, a person or another session, closes it without a message, or anyone passes `--all`). Older events also hold `issue_closed` (its issue became done or canceled), which is no longer written, and `replied` for an item that a plain message of the user closed. A notice
that finds no living creator above its session opens an item for that session instead of being dropped, or is
appended to that session's newest open item by `project.attention.updated` (summary only; its ui stays), the one writer
of that event. An item of a session resolved as `dismissed` by anyone but that session queues a
vibest notice to it in the same transaction.

## Inbox

An inbox row is text for one recipient session (`recipient_session_id`); its id is the explicit `messageId` carried by
its `session.inbox.enqueued` fact, so a row is named by both. A session's original delegation is the message
named by `session.message_id`, written in the same transaction as `session.created`; `result` and `vibest ls` follow
that, not the earliest row. A notice is from `vibest` and may name `about_session_id`. Anything else is an ordinary
message. `delivery` is `steer` when `vibest send --steer` queued the row; pending steered rows come before every other pending row except a
handoff notice (`request_id` `handoff:…`, taken first and alone so the next carrier gets the handoff input), steered rows in the order they were sent, and while a
turn runs a harness that takes its inbox takes only them.

- The `session.inbox.enqueued` sender is a session (`type: "session"`, `environmentId`, `sessionId`, optional
  `agent` and `title`), a plugin, vibest or the user. A stored session sender uses `source_environment_id` and
  `sender_session_id`. A historical name in `sender_environment_name` is not proof of ownership; the inbox may
  show `unresolved` rather than misattribute a sender.
- For ordinary sends, the unique request key includes the sender: both IDs for a session, the plugin ID for a
  plugin, or the actor type for user and vibest. Runs instead use `run_project_id`, `source_environment_id` and
  `request_id` and check the creator. A transfer is deduplicated by source environment and transfer ID. Request
  IDs are opaque; do not derive ownership from their spelling.
- A send from a local agent session names the execution it had open (`senderExecutionId` on `session.inbox.enqueued`,
  `executionId` on `remote.outbox.queued`). `ctx.session.sentIn` counts those rows, including an outbox row whose session has
  since ended or been acknowledged, without counting the original delegation. Archiving a session stops offering
  its pending sends without deleting them; its notices are still offered. A send forwarded directly to another environment writes no local
  inbox fact and is not counted. A transfer uses the sender's item ID as `transferId`. An acknowledgement stops
  retries; it does not prove delivery to a harness. See [return messages](multi-environment.md#links-and-return-messages).
- An execution end alone queues no reply. A notice goes to the nearest living creator, through the outbox for
  a creator in another environment. A notice about a session that has a `workflow_step` row, or about a message that was a
  step's task, is not written at all ([WF2](../features/workflow.md)).

## Workflows

Two operational tables, written directly by `packages/core/src/workflow/sql.ts` with no facts. A row changes once after it is
written, at its end, so `time_updated` of an ended row is its end; rows are never deleted.

- `workflow_run`: one execution of one script. `code` is the script as it was at the start, `creator_session_id` the session
  that started it, `output` the returned value as JSON, `error` the reason of a failure.
- `workflow_step`: one task given to an agent and the output it waits for. Its `id` is the `request_id` of the task's inbox
  row. `key` names the call in the script, unique within the run. `session_id` is the agent, null only when it could not
  start. `output_schema` is a JSON Schema, null when the output is text; `output` is JSON either way. The open step of a
  session is its `running` one whose task is no longer `pending` in the inbox.

## Devices

An operational table, written directly by `packages/core/src/device/store.ts` with no facts: who is signed in is a fact of
now, and a log that is never rewritten must hold no sign-in.

- `device`: one phone that is signed in ([device.md](../features/device.md)). `token_hash` is the SHA-256 of its token,
  `used_at` its last use, written at most once a day. The row is deleted when the phone is removed or was not used for 30
  days.
- In `kv`: `tailscale_https_port` is the port of the address Tailscale serves, used again for the next code;
  `tailscale_target` what that address leads to, `http://127.0.0.1:<port>`, there only while vibestd has it up. By it
  vibestd knows its own address from every other one of the computer.

## Facts

`packages/schema/src/event.ts` provides `Event.durable` and `Event.ephemeral`. The durable event definitions live in
domain modules (`project-event.ts`, `session-event.ts`, `process-event.ts`, `environment-event.ts`), whose definitions are
the field lists, and are registered in `packages/schema/src/durable-event-manifest.ts`. The public event set
(`PublicEvents`) is what a plugin's `event.subscribe` and the durable facts on the HTTP event stream get: each entry is a stored definition, or a view of one
(`Event.omit`) that leaves out fields describing how vibest works inside (`origin`, `messageId`, `runtime`, `processId`,
`senderExecutionId`, `transferId`, `runProjectId`, `routing` on `session.created` and `session.handoff.done`, and `target` on `environment.added`). A plugin has no replacement for those fields: it is not sent `session.updated` or `environment.updated`, it has no `environment.list`, and its `session.list` and `session.get` omit `routing`. The HTTP stream's row views still carry the current session and environment rows, including `routing` and `target` where the row has them; a row is not a replay of the omitted fact. The stored
definition, its earlier codecs and its projector keep those fields, the session and environment rows still store them, and `experimental.session.log` still returns the
stored JSON. `toPublic` projects that view once, naming the fact `eventId` and its time `createdAt`. The plugin API and the durable facts on the HTTP event stream both use that projection; the HTTP envelope also carries the source `environmentId`, distinct from any environment named inside `data`. The bus, the log, the history read and the upgrade codecs keep `id` and `created`. The
others are internal bookkeeping and transport. Each
durable definition carries `durable: { aggregate: "<field>", version: <n> }` (stored as `versionedType = "<name>.<version>"`)
and a `schema`. `Bus.publish` reads `aggregate_id` from `data[def.durable.aggregate]` — every entity id
(`projectId`, `sessionId`, `processId`, `messageId`, `environmentId`) is explicit inside `data`. A key marked optional is absent,
never null, and a string key that is present is never empty. Encoding and decoding refuse keys a definition does not have,
and encoding fails when its JSON does not decode back. `Routing` and `TraceEntry` (with `Change`) from
`packages/schema/src/plugin.ts` are part of the event contract through `process.started.routing`: change them by the same
rules as a fact.

What a fact means beyond its fields:

- `session.created` stores the session's choice (harness, provider?, model?, runtime, routing?) and, for a remote run, its `origin`; `session.handoff.done` stores the new choice, `routing?` and `actor`. The public view of both leaves `routing` out. `environment.added` stores `target`; its public view leaves `target` out. `session.created.messageId` is the original delegation's message; `process.started.pid` records the PID supplied at launch for a root session.
- `process.updated` patches the terminal placement, pid or harness conversation id; `process.ready` may repeat after a
  plugin reload; `process.ended` `handoff` is the carrier being replaced (or a root session moving to another terminal), and `by` says who stopped it.
- `session.execution.allocated` is not a start, and its `typed` is direct input, not an inbox message;
  `session.execution.started` needs attributable start evidence; `session.execution.completed` is a normal end, not task
  acceptance and not a message sent; `session.execution.failed` is only a confirmed error; a stop request is not
  `session.execution.interrupted`; `session.execution.unresolved` (timeout or disconnect) is not a confirmed failure, and a
  later terminal event for that id still applies; `session.execution.input.typed` is more direct input while it is open.
- `session.inbox.enqueued` starts pending and carries no status; its `delivery` is `steer` when `vibest send --steer`
  queued it and `queue` otherwise; `session.inbox.delivery.changed` changes a pending row's `delivery`;
  `session.inbox.delivery.started` is a reservation, not
  delivery, and is not written again for each wait; `session.inbox.delivery.returned` gives a claim the harness never
  accepted back to pending, and a resume's messages when its harness exited before it took them (that exit then fails them); `session.inbox.delivered` hands the message as that execution's
  input; `session.inbox.failed` is a recorded failure, not an unknown result; `session.inbox.dropped` ends local delivery
  responsibility for the message and records why it was dropped.
- `remote.outbox.queued.recipientSessionId` names the session in the destination environment. For an older row without a recipient the matching origin can supply it.

An execution's input is its typed text, or the inbox rows delivered into that execution. A delivery opens the
execution and then writes `session.inbox.delivered` with that execution's id, once the text is its input. A pulled
batch is first a claim: `session.inbox.delivery.started` with no execution. Its accept delivers it into the execution open
then, or opens one; a claim never accepted ends in a `not_started` execution and its rows return to pending for the
next take, and an accept that still comes before that take delivers them. Rows a started execution took are delivered
into it, also when it ends failed, interrupted or lost; their sender is told it ended before replying, unless that
sender ended it by archiving the session. The end and that
delivery are one transaction. Launch arguments are
only how the original delegation is carried; it is not delivered until that write. A second message that arrives while
the delegation is still waiting stays pending and is not part of that execution.

A process started before its terminal opens (a new or resumed start, a handoff candidate) gets `process.updated` once the terminal
is there; it stays one process. Any other start while the session still has a live process first ends that one
`superseded`. One whose terminal never opened ends `launch_failed`, and the session's current process is then the one
before it, if any. Superseded processes are not exits: no reader counts them as one.

A `session.execution.completed` the harness reported carries its reply. A changed harness session id is a `process.updated`,
not an execution field. An execution vibestd gives up (`session.execution.unresolved`: `lost` or `not_started`) is not a
confirmed result: it frees the one live slot, and a later report that names that execution still lands on it.
There is no stored send count. `sentIn` counts the `inbox` and `outbox` send rows for that execution, so ending the
session does not change it. A direct forward records no local send execution, so it adds nothing. One
row has `owner = 1`. A successor's `session.execution.started` clears the previous owner and does not invent its outcome. An end report settles an execution only when it names that execution. The reply text is not an identity: a later
execution finishes from its own report even when the reply matches an earlier one, and a retry that names the earlier
execution changes nothing. A report that names no execution is not applied. Claude and Pi send the execution id they
already knew; agy cannot, so its end report does not choose an execution.

A report that names an execution is written on that execution and leaves a successor and the session unchanged. The harness's integration sends the
process id vibestd started it as (`VIBEST_PROCESS_ID`, or the one the ready report's answer gave after an in-place
restart), and a report naming another process is dropped. A reported end is also written only for the harness the
current process runs, and, for a harness whose integration reports ready, only after that process's ready report
unless the report names the current process: the integration sends its ready report on its own, so under load an
execution's end can arrive before the ready report is written, and a report naming the current process is already
known to come from it.
A harness session id or integration version a report carries is recorded under the same process check. An
end that arrives while the open execution is not yet accepted belongs to earlier activity (a Claude background task's
end, for example): it neither closes that execution nor opens another, and its reply is not kept. vibestd's own closes write only while the
execution they decided about is still open, so an end the harness reported first is the one that stands.

Changing event definitions or tables: durable events are versioned (`"<name>.<version>"`). Adding an optional field keeps
the schema backward-compatible. Adding a table, column, or index uses an incremental migration in
`packages/core/src/database/migration/`. `packages/schema/test/event.test.ts` covers event encoding, decoding, and
manifest round-trips.

## Database engine and domain stores

- `packages/core/src/database/` holds the pure domain-agnostic SQLite and event log engine (`Database.Service` in `database.ts`, `schema.sql.ts`, `rows.ts`, `event-log.ts`, and `migration.ts` + `migration/`). Domain read-model queries and mutations live in independent `Context.Service` stores (`ProjectStore`, `SessionStore`, `InboxStore`, `RemoteStore`, `IssueStore`, `AttentionStore`) inside `packages/core/src/<domain>/{sql*.ts,store.ts}`, sharing one SQLite connection via `Database.Service` and running writes inside `bus.transaction`. The session row
  callers read (`SessionRow`) is built from the read model plus live in-memory state (`SessionLive`). It carries `endedAt`, `parentId`, the current `process`, the `openExecution` (outcome null) and the `lastExecution` (the most recently ended one); a
  session with neither never ran an execution.
- Writes go through intent methods, one per fact: `startProcess` opens a process, except that it reuses a live process
  that has no terminal yet when the harness, provider, model, runtime and routing are identical; `placeProcess` only
  gives the current one its terminal (never a new process id); `startExecution`, `noteConversation`, `rename` and
  `archive` each write their fact when it changes something.
- `commit` runs one transaction and publishes the facts it appended after the commit, in the order it appended them. A nested `commit`
  shares the outer buffer, so only the outermost commit publishes; a rollback publishes nothing. Only the body is
  interruptible: once it has finished, the commit's facts are published before an interrupt lands. The buffer closes
  with its transaction, so a fiber forked inside one must not append.
- `createProject` looks the directory up inside its transaction and creates the project only when none has it: two
  first requests can both miss a lookup made outside it.
- `sendOnce` and `archive` each run in one transaction: a Send accepted before an archive wins, one after
  it is refused. A repeat of a request id returns the row it queued, checked before the archive (it was accepted).
- While a root session moves between terminals, reconciliation skips it so the move does not interrupt delivery of
  pending messages.
- The original delegation stays pending until `session.inbox.delivered` names the recipient execution. Until then it is the
  head of that session's queue. A message with no recipient execution was not handed over.
- A conversation can be resumed when a process of the session that resumed it or reported it has an execution that
  was accepted (the harness has taken an input in it) or has ended, or,
  for a root session, when any process of that session reported the conversation. The read model keeps only each process's latest
  conversation, so an earlier one in the same process no longer counts.

## Opening and migrations

`packages/core/src/database/migration.ts` and `packages/core/src/database/schema.sql.ts` open the file, as OpenCode does:

1. `inspectSchema` reads the file on a read-only connection before it is opened writable. A wrong `application_id`, a
   non-empty file with an older pre-v2 layout (missing `kv`, `event_sequence`, or `event.aggregate_id`), or one whose
   known migrations are all applied but which is missing an object of the current schema, is refused (`SchemaMismatch`)
   without changing its bytes; the message gives the way out, moving it aside with its `-wal` and `-shm` files while
   vibestd is stopped. A file with a pending migration is checked only
   for its `application_id`, its log and its migration ids: its tables are those of an earlier release. A file whose `migration` table records an id unknown
   to this vibest is refused with "was migrated by a newer vibest (migration …): run vibest upgrade". A file whose
   `migration` table lacks one of the baseline ids was last opened by a vibest older than 0.0.2-beta.17, which this
   vibest cannot upgrade: it is refused, its bytes unchanged, with the way out (install 0.0.2-beta.17, start it once,
   then run vibest upgrade) and never the advice to move it aside.
2. An empty file gets the current schema directly, a fresh `kv.event_log` UUID, the owner UUID and every known
   migration marker. The 18 baseline IDs from 0.0.2-beta.17 (`BASELINE_MIGRATIONS`) are frozen. The first
   incremental migration is `20261213000000_environment`; `20261214000000_execution_completed` and `20261222000000_guest` follow. Older binaries that do not recognize a migration
   cannot open the upgraded file.
3. Under the write lock, `open` rechecks the schema and owner. A migrated database must have a matching
   `environment_id`; an unmigrated baseline must not already claim one. A normal reopen does not replay the log.
   Pending migrations run in order in one transaction, recording each marker; then every object is compared with the
   current schema. Failure rolls back the transaction. The triggers protecting ledger rows stay in place.
4. A change after the baseline adds `packages/core/src/database/migration/<timestamp>-<name>.ts` with an ID and
   `up(tx, environmentId)`, registered in `migration.ts`. It contains the text of the tables it creates and
   takes no table from `schema.sql.ts`, which describes today's tables (oxlint). Update `schema.sql.ts` for fresh files
   too. `packages/core/fakes/released-schemas.ts` holds the tables of each released shape, named by the first release
   that had it, and a test upgrades each to the tables of a fresh file; add the last released shape there with the
   migration that changes it. Change working tables, never old facts. The one exception is `20261214000000_execution_completed`: it rebuilds `execution`
   with the `completed` outcome (was `succeeded`) and renames the stored type `session.execution.succeeded` to
   `session.execution.completed`, lifting `event_no_update` only inside that transaction. For the owner migration, see [identity and storage](multi-environment.md#identity-and-storage).
   There are no down migrations. The migration table, not `user_version`, determines pending migrations.
5. `journal_mode = WAL` writes the header, so it is set only after the file is accepted: a refused file keeps its
   database and WAL bytes (its `-shm` may change). `synchronous = NORMAL` cannot corrupt a WAL database; a power loss
   may drop only the last commits, and it saves an fsync per commit.

## Hot paths

- Pending rows: read when a fact for their recipient arrives, and once in a reconcile (at start, when a runtime
  registers or comes back): inbox `WHERE status = 'pending'` through `inbox_status`; the cost does not grow with history. Nothing scans on an interval.
- Open execution of a session: `execution_open`. Live process and pid: `session.process_id`, or `process_live`.
- Session by terminal: `process_terminal`, joined to `session.process_id`.
- Stopping for an update: live sessions (`session_live`), their live process. Order:
  SIGTERM, then one transaction writes an open execution `interrupted`, `process.ended` (restart) and, only when an
  execution was open, a `CONTINUE` inbox row, which Dispatch resumes as a new `process.started` on the same harness session. A refused SIGTERM writes nothing.
- Waiting to start: local sessions not archived with pending input and no live process, by `created_at`
  (`session_waiting`).
- `ls`: sessions by project, the first `task` row, the latest execution and live process as above. `result`: the
  latest ended execution with its `reply`.

## Memory

- One-shot timers (engine): a session's missed-execution, claim and launch checks. Lost with the process; the start-up
  reconcile stands in for them.
- Live status: what the runtime last reported for the terminal (`agentStatus`).
- On start, a `delivering` row of an execution (a hand-over that started and was not confirmed) stays `delivering`. It is not
  delivered again, it is not recorded as a failure, and it does not keep vibestd from stopping: the result is
  unknown. A claim (a `delivering` row with no execution) that nothing accepts in time ends in a
  `not_started` execution, with a notice, and its rows return to `pending`.
  `take` and the launch arguments only reserve the batch (`session.inbox.delivery.started`). Delivery is the
  integration reporting that this execution's input was submitted, or a typed send that both wrote the batch and
  was accepted. A session that never launches does not receive its first message.
- Stopping for an update: the end events are written after SIGTERM, so a crash before it leaves the old process
  running; `process.ended` and the `CONTINUE` row are written in one transaction, so a crash never leaves an
  interrupted session stopped without the input that resumes it.
- Skipped options within one harness change, per-session locks, paste and ack waits: lost with the process; an
  open execution stays open until the harness's execution end, an interrupt, or the process exit (lost) ends it.
- An execution start an integration reports is that execution's `session.execution.started`, written once. An execution end is `session.execution.completed`, `session.execution.failed`
  or `session.execution.interrupted`, written as the hook is admitted (a settlement, so it still lands while vibestd drains).
  The proof that an execution was taken up is that start or its typed text; an inbox row linked into it is not, since a
  task is linked before the runtime gets it.
- The integration version a session's requests carry, until its next `process.ready` records it.
- A root session moving to another terminal (the user chose "Move it to this terminal" in `vibest`): its inbox rows stay pending.

## Not stored

- **Host fingerprint and identity name**: `<home>/identity.json`, alongside the UUID also pinned in the database ([identity and storage](multi-environment.md#identity-and-storage)).
- **Run**: none. Who started a session is `parent_session_id`; a skill that drives several sessions keeps their
  ids itself.
- **Capabilities**: the agent definition, in configuration.
- **Workspace**: `session.directory`.
- **Subscription**: vibestd memory, polled from CLIs and reported by plugins.
- **Remote session replicas**: only the owning environment holds a session and its processes.

## Retention

None for now. Later: delete whole sessions that ended more than N days ago, with their facts and inbox rows (a
compaction of the log).
