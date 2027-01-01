# Automation

Vibest runs automations on a schedule or an MCP event. An automation sends a prompt or runs a CodeMode script that
decides whether to wake an agent.

## AUTO1. Scheduled triggers (`at`, `every`, `cron`) with event-driven timers

`vibest automation create` accepts `at` (a delay such as `in 10 minutes`, an ISO instant with offset or a zoned wall time),
`every` (a duration such as `30 seconds`) and `cron` with an IANA time zone. Vibest sets a timer for the next run,
including any retry delay, without polling. After downtime, missed intervals coalesce into one run without shifting
the schedule. That run starts after vibestd has checked which sessions still run, or after 30 seconds, so it wakes a
session whose terminal is gone. A repeated wall time when daylight saving ends does not fire a cron job twice.

## AUTO2. 0-Token CodeMode gate (`action.type === "code"`)

A code action names a file, not a path: `--code-file <file name>` (`action.codeFile`) is read by vibestd, not the CLI,
from the codemode folder of the calling session (`~/.vibest/projects/<project>/sessions/<session>/codemode`, named in the
Session section), or from the project's codemode folder (`~/.vibest/projects/<project>/codemode`) when the user calls with
no session. A name with a path separator is refused, and a missing file is refused with `CodeFileNotFound` naming the
folder. The source is read once, at create or update, and kept with the automation, so `get` shows it as `action.code`
next to `action.codeFile`, and archiving the session does not break the automation. `--code-args <json>`
(`action.codeArgs`) are the arguments the code reads as `input.args`. `vibest mcp exec --code-file <file name>` reads
from the same folder by the same rule.

Vibest checks the script before saving it (AUTO9). It runs in [CodeMode](codemode.md) with a 30-second timeout,
a limit of 20 tool calls and bindings `input`, `state`, `now`, `runs`, `args` and, for an event, `event`. At runtime, a tool
path starting with `automation.` or containing `.automation_` pauses the automation with `tool_denied` before the call
runs. The two exceptions are `vibest.automation_list` and `vibest.automation_get`.

Return `null` or `{ state?, done?, send?: { prompt, target? } }`; extra fields are refused. Without `send`, no agent
runs or receives a message. A script can still call a decision model (AUTO8). With `send`, Vibest saves `state` and
`done` only after delivery succeeds.

## AUTO3. Prompt delivery, target routing, and unread coalescing

Write the prompt after `--`. Choose a target for the automation:

- With no target, a run sends to the creating session. A user creating a prompt automation outside a session must name a target.
- `--session <session>` (`target: { type: "send", sessionId }`) sends to an existing session in the same project (AUTO13).
- `--agent <agent>` (`--agent <agent> --session same`, `target: { type: "run", agent, session: "same" }`) keeps one lasting child session for the automation, storing its id in `agentSessionId`, and wakes it on every later run, also after it was stopped; it starts a new one only when none is stored, it was archived, or another agent is named (AUTO11).
- `--agent <agent> --session new` (`target: { type: "run", agent, session: "new" }`, or omitted `session` in the API) starts one child per run (AUTO11).

A script’s `send.target` overrides the choice for that run. Each delivery has a request id: `aut:<id>:<run>`, with
`:send` appended for a script.

A scheduled run is skipped while the run before it is not finished: for a prompt with `--session`, its message is still
pending; with `--agent` (prompts and scripts, checked before the script runs), its lasting session still works or has a
pending message, or with `new` its agent still works, waits for a place or has not taken its task. The run records
`lastOutcome: "skipped"` and advances the schedule. This check does not apply to `run-now` or event triggers; with
`same` the message waits for the end of the turn.

## AUTO4. Operational single-table SQLite persistence and optimistic CAS `settle`

The SQLite `automation` table survives a restart and a rebuild of the event projections. Automation changes do not
append `automation.*` facts to the event log. Removing an automation deletes its row. Finishing a run cannot undo a
pause or removal, or count the same run twice.

## AUTO5. MCP SEP-3415 push event streams and `event_position` cursor durability

An `event` automation subscribes to `events/stream` on a connected MCP server that advertises push delivery. Vibest
checks trigger arguments against `inputSchema` and event data against `payloadSchema`. It limits the serialized
`{ id, timestamp, data }` to 16 KiB and the cursor to 4 KiB. In prompts it labels the event JSON as untrusted data
and indents it.

Vibest saves the cursor and last event id in `event_position` without adding log entries. Repeating the last event id
does not run the automation again. If the server reports `truncated: true` or reconnects with a null cursor after
opening, the automation pauses and explains the gap.

## AUTO6. Failure backoff and auto-pause protection

After a transient failure, a scheduled script retries in one minute. Three consecutive failures pause it. Invalid code,
forbidden calls, invalid results, failed deliveries and invalidated streams pause it immediately. `lastOutput` gives
the reason. Beyond 2,000 lines or 50 KiB the preview names the full file in the project's scratchpad. See AUTO10
for who receives the notice.

## AUTO7. HttpApi surface, server capability, and `vibest automation` CLI

The CLI exposes `vibest automation create|ls|get|pause|resume|update|remove|rm|run-now`. See the
[API contract](../../packages/protocol/openapi.json) for routes. `server.ping` keeps `capabilities.automation: true`.

`vibest automation create` uses the current Project (P14). `vibest automation ls` outside a repository lists all
Projects’ automations a page at a time (P15). After `server.connected`, a client reads `automation.list` once, then
applies `automation.updated` (the whole automation) and `automation.removed` (its id and project).

## AUTO8. Decision models inside a code gate

With `experimental.generate.decisions` enabled for CodeMode (CM7), an automation's code gate can call
`tools.vibest.experimental_generate_decisions` with the creating session as caller, and decide from the answer's probabilities
whether to `send` a prompt, still spending no agent tokens when it does not. Working means `run-now` of such a gate
stores the decision model's probability in the automation's state.

## AUTO9. Saved scripts are checked against the current CodeMode API

Vibest checks each `tools.vibest.<tool>` against the current `codemode.vibest` allowlist and declarations. For a call
with no argument or an object literal, it checks argument names and required fields. A spread or computed key skips
the required-field check. Vibest skips checks for other MCP servers to avoid starting them. It also skips scripts in
which every `tools` is a name they declare themselves.

Creating, replacing or resuming an invalid script fails with line numbers. Vibest checks all active scripts at startup
and each script before every run, using the current allowlist. A failed startup check pauses the automation, records
the errors in `lastOutput` for `ls` and `get`, and sends the AUTO10 notice.

## AUTO10. Paused automations are repaired by the agent that created them

Vibest never rewrites a script. An automatic pause sends one notice with the automation id, name, trigger, reason and
repair steps. A manual run while paused does not repeat it.

For both prompts and scripts, Vibest notifies the creating session first. If it cannot receive messages, Vibest tries
an existing `--session` target in the same project. If neither can take the notice, Vibest opens an attention item
for the user. One case is quiet: a session created the automation, a send failed because the session it was meant for (the
`--session` target, the target the script returned, or else the creator) is archived, and the creator is archived too.
Then the automation only pauses, with the reason in its last output. A refused agent start still asks. A pause never
starts a new agent, even with `--agent`.

- For a script error, inspect `vibest mcp types` and `vibest automation get <id>`. Replace the script with
  `vibest automation update <id> --code-file <file name>`. A valid replacement clears the failure count and retry delay
  and resumes the automation.
- For an unreachable target, use `vibest automation update <id> --session <session>` then `vibest automation resume <id>`,
  or recreate the automation from a live session. Remove it with `vibest automation remove <id>` if no longer needed.

`update` keeps the id, name, creator, state and run history. Only supplied fields change: the target, script or
`--code-args`, prompt after `--`, or schedule (`--at`, `--every` or `--cron` with optional `--time-zone`). A new schedule
recomputes the next run. An event trigger stays unchanged.

## AUTO11. An agent run waits for a slot and starts once

Each agent run starts one child with the run’s request id. Without a free slot it waits as `queued` in `vibest ls`.
Restarting vibestd neither loses it nor starts it twice. A refused start, for example an unknown agent, pauses the
automation with the reason in `lastOutput` and leaves no session.

With `new`, once a run has started its session, the automation archives the session of the round before, keeping
branches, replies and any unsaved files in `refs/vibest/<session id>` (named in `lastOutput`). It leaves that session
alone for good if it is working, queued, has an unread message, an open question, Attention item, open issue or running
workflow step, if anyone other than the automation wrote to it by message or in its terminal (including a prompt typed
inside a running turn), or if its conversation record cannot be read.

## AUTO12. Any session of the automation's project, or the user, changes an automation

The user and any session in the project can `pause`, `resume`, `update`, `remove` or `run-now`, regardless of who created
the automation. Another project’s session gets `Forbidden`. All sessions can use `get` and `ls`.

## AUTO13. An automation sends only within its project, as the one who created it

A session target keeps the supplied id or unique local prefix. Vibest resolves it on creation, update and delivery.
An unknown, ambiguous or cross-project target fails validation with `InvalidAutomation` and nothing is saved. Delivery
and the unread check use the resolved id. A missing, archived or cross-project target pauses the automation (AUTO10).

`--agent` requires a creating session. When a session has to be started (the first run of `same`, after it is archived,
when another agent is named, or every run of `new`), Vibest checks that the creator still exists in the same project, is
not archived and has a worktree. Otherwise it pauses with the reason. Once a `same` session exists, later runs wake it
even if the creator was archived. As with `vibest run` (S1), a started child gets a new worktree of its own. `vibest.idle-stop`
spares a `same` session from archiving while its automation is not done (G20).

A send names its creator, even after that session is archived, or the user if no session created it. Only Vibest’s
own notices come from Vibest. No notice goes to a session in another project.

## AUTO14. Nobody is asked while a scheduled agent works

While an agent that `--agent` started works on the execution the automation started (its task has the request id
`aut:<automation>:<run>`) or on a later round the automation sent to its own `same` session, Vibest refuses each permission, question and plan at once, never says yes and chooses no
option. Where the harness can carry words, the model reads:

```
Nobody is here to answer: this run was scheduled.
Go on without it, and say in your result what you left out.
```

The refused question never appears in Attention or as "Needs you" and tells the starter nothing. Grok Build and
Antigravity refuse in the guard of the tool call, before the dialog opens. An Antigravity plan is answered with the
words as a message, and the turn that reads it belongs to the same run. Pi's dialogs carry no words back, so an
extension only sees the dialog dismissed. Leaving Grok Build's plan mode is refused with Grok's own text. A block that
no answer can end (a sign-in, a menu of the terminal) ends the execution as failed after three seconds, and the starter
is told that the run failed. A person who writes to the same agent afterwards starts a new execution, whose questions
wait for them. `--session <session>` and workflow runs are unchanged.

Working means an automation's agent asks, reads the refusal, ends its turn by itself and no request is listed; the next
run is skipped while it works; a question in a later execution that a person started is listed.
