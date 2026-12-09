# Automation

vibestd runs native event-driven automations (`at`, `every`, `cron`, and MCP `SEP-3415` push `event` triggers) backed by an OpenCode-aligned single operational SQLite `automation` table and 0-token Psychoscript CodeMode gates. Each capability below says what it is and when it counts as working.

## AUTO1. Scheduled triggers (`at`, `every`, `cron`) with event-driven timers

`vibest api automation.create` accepts one-shot `at` triggers (`"in 10 minutes"`, ISO instants with offsets, or zoned wall-clock times), periodic `every` durations (`"30 seconds"`, `"5 minutes"`, `"1 hour"`), and `cron` expressions parsed with IANA time zone support. `vibestd` runs zero background polling loops: it arms a single cancellable one-shot timer (`automation.next`) for `MIN(next_due_at)` and re-arms on `create`, `pause`, `resume`, `remove`, `tick`, and `runNow` (plus startup). Missed `every` intervals during downtime coalesce into a single run while preserving phase, and `cron` schedules skip repeated wall-clock instants during DST fallback so no slot fires twice.

## AUTO2. 0-Token CodeMode gate (`action.type === "code"`)

Code actions are checked at creation via `CodeMode.check(code)` (see AUTO9) and execute
inside the confined `@vibest/codemode` `psychoscript/effect` bytecode VM (`30s` timeout, `20` max MCP tool calls, `32 KiB`
log cap) with bindings `{ input, state, now, runs, args, event? }` and lazy `Host.namespace` `@vibest/mcp` tool
dispatch. A runtime `allowTool` policy guard forbids `shell` and recursive `automation.*` / `*.automation_*` tools (except the read-only `vibest.automation_list` and
`vibest.automation_get`) before
any invocation, immediately pausing the automation with `ToolDenied` if attempted. Return values are decoded strictly
(`null` or `{ state?, done?, send?: { prompt, to? } }`, rejecting excess properties). When `send` is omitted, zero LLM
tokens are spent and no session message or run occurs; when `send` is present, state and `done` commit only after
session delivery succeeds.

## AUTO3. Prompt delivery, target routing, and unread coalescing

`prompt` actions and CodeMode `send` handoffs deliver to an existing session (`{ sessionId }` via `Session.send`) or run a new agent session (`{ agent }`, as `vibest run` does, created by the automation's session), defaulting to the creating session when `to` is omitted. Every delivery carries a deterministic `aut:<id>:<run>` (or `aut:<id>:<run>:send` for code handoffs) request id persisted in `last_message_id`. When a scheduled timer `prompt` action targeting a specific session fires while its previous `last_message_id` is still `status = 'pending'` in `inbox`, `vibestd` coalesces the delivery by recording `lastOutcome: "skipped"` and advancing `next_due_at` without queuing a duplicate prompt.

## AUTO4. Operational single-table SQLite persistence and optimistic CAS `settle`

Automations live in a single operational SQLite table (`automation`, created by `20261125000000_automation`, separate from `PROJECTION_TABLES`), with zero `automation.*` rows in the append-only `event` log. `Bus.rebuild` and `equalToReplay` never drop or wipe `automation` rows. All SQL writes live exclusively in `packages/core/src/automation/sql.ts`. `remove` physically deletes the row, and run settlement uses optimistic CAS (`WHERE id = ? AND run_count = ? AND status = 'active' | status <> 'done'`) so concurrent `pause`, `remove`, or overlapping runs cannot clobber status or double-increment `run_count`.

## AUTO5. MCP SEP-3415 push event streams and `event_position` cursor durability

`event` automations subscribe to connected MCP servers advertising `delivery: ["push"]` via `events/stream`, managed in a `FiberMap<Automation.ID>`. `inputSchema` and `payloadSchema` are validated fail-closed, event payloads are capped at `16 KiB`, and cursors are capped at `4 KiB`. Stream resume progress is stored in a single `event_position` JSON column (`{ cursor?: string | null, id?: string }`): `{}` on create, `{ cursor: null }` immediately after stream open before the first heartbeat, updated in place on heartbeats and events with zero `event` writes. Duplicate `eventId` deliveries matching `event_position.id` are skipped. If the server reports `truncated: true` or reconnects with a `null` cursor after opening, the automation pauses with an explicit diagnostic instead of silently dropping events. Untrusted event JSON injected into prompts is safely fenced and indented.

## AUTO6. Failure backoff and auto-pause protection

Transient failures in scheduled CodeMode runs back off by 1 minute and auto-pause after 3 consecutive failures (`MAX_CODE_FAILURES = 3`). Invalid code errors (parse errors, forbidden tools, invalid return shapes), failed delivery handoffs, and event-stream invalidations pause immediately with a bounded diagnostic in `lastOutput`. Every automatic pause of a code automation sends the repair notice of AUTO10.

## AUTO7. HttpApi surface, server capability, and `vibest api automation.*`

`vibestd` advertises `capabilities.automation: true` in `server.ping`, exposes the `server.automation` HttpApi group (`/api/automation`, `/api/automation/:id` with `GET`, `PATCH` and `DELETE`, `/pause`, `/resume`, `/run-now`, `/tick`) documented in `packages/protocol/openapi.json`, and the CLI calls them as `vibest api automation.create|list|get|pause|resume|update|remove|runNow|tick`. `automation.create` from the user belongs to the Project its `vibest-project-id` names (the CLI finds it from the folder it runs in): a folder that is no Project answers `ProjectNotFound`, and no automation is recorded with a folder as its project (P14). An automation stores no folder: the folder an agent it starts runs in is taken from ids at run time, the creating session's recorded worktree while that session lives, otherwise the project's directory; a session that records no worktree is refused at create rather than given the project's folder. `automation.list` outside any repository lists every Project's automations, a page at a time (P15).

## AUTO8. Decision models inside a code gate

With `experimental.generate.decisions` enabled for CodeMode (CM7), an automation's code gate can call
`tools.vibest.experimental_generate_decisions` with the creating session as caller, and decide from the answer's probabilities
whether to `send` a prompt, still spending no agent tokens when it does not. Working means `run-now` of such a gate
stores the decision model's probability in the automation's state.

## AUTO9. Saved scripts are checked against the current CodeMode API

A code action's script is checked against the `tools.vibest.*` declarations vibestd gives scripts right now (the
`codemode.vibest` allowlist decides which exist): every `tools.vibest.<tool>` it names must exist under that exact name,
and a call with no argument or an object literal must use only the tool's argument names and give its required ones (a
spread or computed key leaves the required ones unchecked). Tools of other MCP servers are not checked, because listing them would start
those servers, and neither is a script that binds a name `tools` of its own. The check runs when an automation is created (a script that
fails is refused with the errors, one per line with its line number), when vibestd starts (so after every update or
`codemode.vibest` change) for every active automation, and on `resume`. An active automation whose script fails when
vibestd starts is paused with the errors in `lastOutput`, which `vibest api automation.list` and `automation.get` show, and gets the
repair notice of AUTO10; `resume` refuses while the script still fails. Working means a script calling a tool
that does not exist is refused at create, and a saved script whose tool the allowlist no longer offers is paused with
the reason when vibestd restarts and cannot be resumed.

## AUTO10. Paused code automations are repaired by the agent that created them

vibest never rewrites a script; the agent that created the automation repairs it. Every automatic pause of a code
automation (the startup check of AUTO9, an invalid result, a failed handoff, repeated failed runs, an invalidated event
stream) goes through one notice: a message from vibest to the creating session that names the automation (id, name,
trigger), gives the reason (the check errors or the bounded last output), and lists the commands to repair it without
asking: `vibest api codemode.declarations` for the tools a script can call now, `vibest api automation.get --automation-id <id>`
for the script and its output, `vibest api automation.update --automation-id <id> --code @<file>`, or `vibest api
automation.remove --automation-id <id>`. Exactly one party is told,
once, at the moment of the pause, in this order: (1) the creating session, when it is live or resumable (not archived);
(2) only when the creator cannot be reached, the automation's target: a target session (`to: {sessionId}`) that is not archived
receives the notice, and a target agent (`to: {agent}`) is started the way a trigger starts it, under the project's entry
session, with the notice as its task; (3) only when neither can take it (no creator, the target session archived or gone,
or no entry session to start the agent under), an item in the user's attention queue of the automation's project, so the
user can hand it to a session. The automation stays paused in every case, so the target is activated once per pause, not
on every failure, and a manual run of an automation that is already paused tells no one again; transient failures keep their backoff and reach this path only when they pause the automation.

`vibest api automation.update --automation-id <id>` (`PATCH /api/automation/:id`) changes an automation in place and
keeps its id, name, creator, state and run history. It takes the fields of create that can change: a new schedule
trigger (`trigger` in `--data`: `at`, `every` or `cron`, with `tz`), which recomputes the next due time; a new script
(`--code`, or `--code @<file>`) of a code automation or a new prompt (`--prompt`) of a prompt automation; and a new
target (`to` in `--data`: `{"sessionId": …}` or `{"agent": …}`). Only the
given fields change. A new script gets the same check as create and is refused with the errors when it fails; when it
passes, the failure count and backoff are cleared and a paused automation resumes. An event automation keeps its event
trigger. Working means a script that fails at run pauses the automation, its creating session receives the notice; with the
creating session archived, a target session receives the notice, an agent target is started with it, and an automation
whose target session is archived too becomes an attention item; after
`automation.update` with a working script the automation is active and its next run succeeds, and an hourly automation
updated to a one-second interval keeps its id and fires on the new interval.

## AUTO11. An agent run waits for a slot and starts once

A `{ agent }` delivery runs one new session with the deterministic request id of its run, so it starts the same way
`vibest run` does: with no free slot the session waits (`vibest list` shows it with `waiting: true`), and a vibestd restart
neither loses it nor runs the automation again. A run whose start is refused (an unknown agent, for example) pauses the
automation with the reason in `lastOutput` and leaves no session. Working means one session waits for a slot after
`run-now` with the only slot taken, it is still the one session after vibestd restarts, and a refused run pauses the
automation.

## AUTO12. Only the creating session or the user changes an automation

`pause`, `resume`, `update` and `remove` of an automation are accepted from the user (the CLI or the UI) and from the
session that created it. Another session is refused with `Forbidden`, and the refusal names the creating session to
ask. When no session can repair it any more (the user created it, or its creating session is archived), the session
that AUTO10 hands the repair to has to be able to change it, so then any session of the automation's project may;
a session of another project is still refused. `automation.get`, `automation.list` and `automation.runNow` stay open to every session. Working means
another session's `pause`, `resume`, `update` and `remove` are refused with the creating session named, and the user
and the creating session can still pause and resume it.
