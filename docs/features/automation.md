# Automation

vibestd runs native event-driven automations (`at`, `every`, `cron`, and MCP `SEP-3415` push `event` triggers) backed by an OpenCode-aligned single operational SQLite `automation` table and 0-token Psychoscript CodeMode gates. Each capability below says what it is and when it counts as working.

## AUTO1. Scheduled triggers (`at`, `every`, `cron`) with event-driven timers

`vibest automation create` accepts one-shot `at` triggers (`"in 10 minutes"`, ISO instants with offsets, or zoned wall-clock times), periodic `every` durations (`"30 seconds"`, `"5 minutes"`, `"1 hour"`), and `cron` expressions parsed with IANA time zone support. `vibestd` runs zero background polling loops: it arms a single cancellable one-shot timer (`automation.next`) for `MIN(next_due_at)` and re-arms on `create`, `pause`, `resume`, `remove`, `tick`, and `runNow` (plus startup). Missed `every` intervals during downtime coalesce into a single run while preserving phase, and `cron` schedules skip repeated wall-clock instants during DST fallback so no slot fires twice.

## AUTO2. 0-Token CodeMode gate (`action.type === "code"`)

A code action names a file, not a path: `--code-file <file name>` (`action.codeFile`) is read by vibestd, not the CLI,
from the codemode folder of the calling session (`~/.vibest/projects/<project>/sessions/<session>/codemode`, named in the
Session section), or from the project's codemode folder (`~/.vibest/projects/<project>/codemode`) when the user calls with
no session. A name with a path separator is refused, and a missing file is refused with `CodeFileNotFound` naming the
folder. The source is read once, at create or update, and kept with the automation, so `get` shows it as `action.code`
next to `action.codeFile`, and archiving the session does not break the automation. `--code-args <json>`
(`action.codeArgs`) are the arguments the code reads as `input.args`. `vibest mcp exec --code-file <file name>` reads
from the same folder by the same rule.

Code actions are checked at creation via `CodeMode.check(code)` (see AUTO9) and execute
inside the confined `@vibest/codemode` `psychoscript/effect` bytecode VM (`30s` timeout, `20` max MCP tool calls) with bindings `{ input, state, now, runs, args, event? }` and lazy `Host.namespace` `@vibest/mcp` tool
dispatch. A runtime `allowTool` policy guard forbids `shell` and recursive `automation.*` / `*.automation_*` tools (except the read-only `vibest.automation_list` and
`vibest.automation_get`) before
any invocation, immediately pausing the automation with error kind `tool_denied` if attempted. Return values are decoded strictly
(`null` or `{ state?, done?, send?: { prompt, target? } }`, rejecting excess properties). When `send` is omitted, zero LLM
tokens are spent and no session message or run occurs; when `send` is present, state and `done` commit only after
session delivery succeeds.

## AUTO3. Prompt delivery, target routing, and unread coalescing

An automation is a deferred send or a deferred run, so it takes the words of those two commands. Its target belongs to the automation, not to its action: `--send-to <session>` (`target: { type: "send", sessionId }`) sends each run to an existing session as `vibest send` does, and `--run-agent <agent>` (`target: { type: "run", agent }`) starts a new session of that agent each run as `vibest run --agent` does, created by the automation's session; with no target, each run sends to the creating session. The prompt is written as `vibest send` and `vibest run` take it, after `--` (`action: { type: "prompt", prompt }`), and a code handoff's `send.target` overrides the automation's target for that run. A target session must belong to the automation's own project (AUTO13), and the target sees who is behind the prompt: the session that created the automation, or the user when no session did. Every delivery carries a deterministic `aut:<id>:<run>` (or `aut:<id>:<run>:send` for code handoffs) request id persisted in `last_message_id`. When a scheduled timer `prompt` action targeting a specific session fires while its previous `last_message_id` is still `status = 'pending'` in `inbox`, `vibestd` coalesces the delivery by recording `lastOutcome: "skipped"` and advancing `next_due_at` without queuing a duplicate prompt.

## AUTO4. Operational single-table SQLite persistence and optimistic CAS `settle`

Automations live in a single operational SQLite table (`automation`, created by `20261125000000_automation`, separate from `PROJECTION_TABLES`), with zero `automation.*` rows in the append-only `event` log. `Bus.rebuild` and `equalToReplay` never drop or wipe `automation` rows. All SQL writes live exclusively in `packages/core/src/automation/sql.ts`. `remove` physically deletes the row, and run settlement uses optimistic CAS (`WHERE id = ? AND run_count = ? AND status = 'active' | status <> 'done'`) so concurrent `pause`, `remove`, or overlapping runs cannot clobber status or double-increment `run_count`.

## AUTO5. MCP SEP-3415 push event streams and `event_position` cursor durability

`event` automations subscribe to connected MCP servers advertising `delivery: ["push"]` via `events/stream`, managed in a `FiberMap<Automation.ID>`. `inputSchema` and `payloadSchema` are validated fail-closed, event payloads are capped at `16 KiB`, and cursors are capped at `4 KiB`. Stream resume progress is stored in a single `event_position` JSON column (`{ cursor?: string | null, eventId?: string }`): `{}` on create, `{ cursor: null }` immediately after stream open before the first heartbeat, updated in place on heartbeats and events with zero `event` writes. Duplicate `eventId` deliveries matching `event_position.eventId` are skipped. If the server reports `truncated: true` or reconnects with a `null` cursor after opening, the automation pauses with an explicit diagnostic instead of silently dropping events. Untrusted event JSON injected into prompts is safely fenced and indented.

## AUTO6. Failure backoff and auto-pause protection

Transient failures in scheduled CodeMode runs back off by 1 minute and auto-pause after 3 consecutive failures (`MAX_CODE_FAILURES = 3`). Invalid code errors (parse errors, forbidden tools, invalid return shapes), failed delivery handoffs, and event-stream invalidations pause immediately with the diagnostic in `lastOutput`. An output or reason over 2,000 lines or 50 KiB is stored as its first part with a marker that names the file in the project's scratchpad holding it whole. Every automatic pause sends the repair notice of AUTO10.

## AUTO7. HttpApi surface, server capability, and `vibest automation` CLI

`server.ping` keeps the frozen `capabilities.automation: true` of 0.0.2-beta.17, `vibestd` exposes the `server.automation` HttpApi group (`/api/automation`, `/api/automation/:id` with `GET`, `PATCH` and `DELETE`, `/pause`, `/resume`, `/run-now`) documented in `packages/protocol/openapi.json`, and the CLI exposes `vibest automation create|ls|get|pause|resume|update|remove|rm|run-now`. `automation create` from the user belongs to the Project its `vibest-project-id` names (the CLI finds it from the folder it runs in): a folder that is no Project answers `ProjectNotFound`, and no automation is recorded with a folder as its project (P14). An automation stores no folder: an agent it starts runs in the creating session's recorded worktree, read at run time. A run whose creating session is gone pauses before it starts (AUTO13), and one whose creating session records no worktree pauses with that reason. `automation ls` outside any repository lists every Project's automations, a page at a time (P15). The event stream sends an `automation.updated` row with the whole automation each time one is created, updated, paused, resumed or run, or a run ends, and `automation.removed` (its id and project) when one is removed, so a client reads `automation.list` once after `server.connected` and applies the rows.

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
vibestd starts is paused with the errors in `lastOutput`, which `vibest automation ls` and `get` show, and gets the
repair notice of AUTO10; `resume` refuses while the script still fails. Working means a script calling a tool
that does not exist is refused at create, and a saved script whose tool the allowlist no longer offers is paused with
the reason when vibestd restarts and cannot be resumed.

## AUTO10. Paused automations are repaired by the agent that created them

vibest never rewrites a script; the agent that created the automation repairs it. Every automatic pause of a code
automation (the startup check of AUTO9, an invalid result, a failed handoff, repeated failed runs, an invalidated event
stream) goes through one notice: a message from vibest to the creating session that names the automation (id, name,
trigger), gives the reason (the check errors or the bounded last output), and lists the commands to repair it without
asking: `vibest mcp types` for the tools a script can call now, `vibest automation get <id>` for the code and its
output, `vibest automation update <id> --code-file <file name>` with a fixed file in the codemode folder, or `vibest automation remove <id>`. Exactly one party is told,
once, at the moment of the pause, in this order: (1) the creating session, when it is live or resumable (not archived);
(2) only when the creator cannot be reached, the automation's target: a target session (`--send-to`) of the automation's project that is not archived
receives the notice at the session that target resolved to (an exact id or a unique prefix); (3) only when neither can take it (no creator, a target agent (`--run-agent`), which has no session to
start it under, or the target session archived or gone), an item in the user's attention queue of the automation's project, so the
user can hand it to a session. The automation stays paused in every case, so the target is activated once per pause, not
on every failure, and a manual run of an automation that is already paused tells no one again; transient failures keep their backoff and reach this path only when they pause the automation. The reason of the pause chooses the steps the notice gives: a pause caused by the target (gone, archived, in another project, or an agent target whose creating session is gone) gives `vibest automation update <id> --send-to <session>` then `resume`, or removing it and creating it again from a living session; only the other pauses of a code automation give the script steps.

`vibest automation update <id>` (`PATCH /api/automation/:id`) changes an automation in place and keeps its id, name,
creator, state and run history. It takes the fields of create that can change: a new schedule trigger (`--at`, `--every`
or `--cron`, with `--time-zone`), which recomputes the next due time; new code (`--code-file <file name>`) or new arguments
(`--code-args`) of a code automation or a new prompt (after `--`) of a prompt automation; and a new target
(`--send-to` or `--run-agent`). Only the
given fields change. A new script gets the same check as create and is refused with the errors when it fails; when it
passes, the failure count and backoff are cleared and a paused automation resumes. An event automation keeps its event
trigger. Working means a script that fails at run pauses the automation, its creating session receives the notice; with the
creating session archived, a target session receives the notice, a `--run-agent` target is started with it, and an automation
whose target session is archived too becomes an attention item; after
`automation update` with a working script the automation is active and its next run succeeds, and an hourly automation
updated to a one-second interval keeps its id and fires on the new interval.

## AUTO11. An agent run waits for a slot and starts once

A `{ type: "run", agent }` delivery runs one new session with the deterministic request id of its run, so it starts the same way
`vibest run` does: with no free slot the session waits (`vibest ls` shows its state as `queued`), and a vibestd restart
neither loses it nor runs the automation again. A run whose start is refused (an unknown agent, for example) pauses the
automation with the reason in `lastOutput` and leaves no session. Working means one session waits for a slot after
`run-now` with the only slot taken, it is still the one session after vibestd restarts, and a refused run pauses the
automation.

## AUTO12. Any session of the automation's project, or the user, changes an automation

`pause`, `resume`, `update`, `remove` and `run-now` of an automation are accepted from the user (the CLI or the UI) and
from any session of the automation's project; permissions do not tell a person from an agent, and the project is the
only boundary. A session of another project is refused with `Forbidden`. `get` and `ls` stay open to every session.
Working means a second session of the project updates, pauses, resumes, runs and removes another session's automation and
one the user created, and a session of another project is refused each of them.

## AUTO13. An automation sends only within its project, as the one who created it

An automation's target session must be a session of the automation's own project. The saved target keeps the reference it was given, an exact session id or a unique prefix of a local one. That reference is resolved once at create, at update and on every delivery, and the send and the unread check use the session id that resolved, not the saved text. The target is checked when the automation is created and when it is updated (another project, an ambiguous prefix or an unknown reference is refused with `InvalidAutomation` and nothing is saved), and again by every delivery: a delivery that finds its target in another project, archived or gone pauses the automation, and AUTO10's notice goes out. That notice never goes to a session of another project, and the
notice of a prompt automation never starts a session (it goes to the user side instead). A `--run-agent` target starts
each run as a child of the session that created the automation, in that session's worktree, so every run checks that the
creating session still exists, is not archived and is in the automation's project; otherwise the automation pauses with
that reason. A user-created automation has no session to start the run under, so an agent target is refused at create
there. The message carries who is behind it: the session that created the automation (for a session target also after
that session is archived: the automation keeps running and keeps it as the named sender), or the user when no session
did. Only vibest's own notices about an automation (paused, failed) come from vibest. Working
means an automation targeting a session of another project is refused at create, and none is recorded.
