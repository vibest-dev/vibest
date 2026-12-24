---
name: automation
description: Create and manage scheduled or event-driven background automations (`vibest automation`), including 0-token CodeMode gates that wake you only on a result. Use for recurring or event-driven work and for waiting for CI or pull request results instead of watching or polling in the shell.
---

# Automations (`vibest automation`)

CodeMode, MCP tools and MCP events are the `mcp` skill (`vibest skill get mcp`).

Create scheduled or event-driven background automations:

```sh
vibest automation create <name> \
  (--at '<time>' | --every '<dur>' | --cron '<expr>' | --event-server <s> --event <ev> [--event-args '<json>']) \
  [--send-to <session> | --run-agent <agent>] [--time-zone <iana>] [--expires '<time>'] \
  (--code-file <file name> [--code-args '<json>'] | -- '<prompt>')
```

An automation is a deferred `vibest send` (`--send-to`) or a deferred `vibest run --agent` (`--run-agent`), and its prompt is written the same way, after `--`.

- `--every` accepts durations such as `"30 seconds"`, `"10 minutes"`, `"2 hours"`, or shorthand like `"30s"`, `"10m"`, `"2h"`.

- With no target, each run sends to the session that created the automation (you). A `--send-to` target must be a session of the same project. A `--run-agent` target starts each run as a child of the session that created the automation, so that session must still exist: once it is archived, the automation pauses at its next run.
- `--run-agent <agent>` starts one new session of that agent per run, as `vibest run` does: it waits in `vibest ls` when no slot is free, and a run never starts it twice. A run whose start is refused pauses the automation, and `vibest automation get <id>` shows the reason in `lastOutput`.
- **0-token CodeMode gate (`--code-file <file name>`)**:
  - Write the code into a file of your codemode folder (its path is in your Session section) and name the file; vibestd reads it at create or update and keeps the code, so `vibest automation get <id>` shows it as `action.code`.
  - Receives `input = { state, now, runs, args, event? }` (plus `tools.*`); `args` is the `--code-args` value.
  - Return nothing / `null` (or `{ state }` without `send`) to stay silent and spend **0 LLM tokens**.
  - Return `{ state?, done?, send: { prompt, target? } }` (`target`: `{ type: "send", sessionId }` or `{ type: "run", agent }`) to wake the target session with a message (set `done: true` to mark the automation finished).
- **Waiting for CI, a pull request or any long external result**: create a code automation and end your execution; it wakes you. Never block or poll in your shell (`gh pr checks --watch`, `gh run watch`, `sleep` loops, background polling). The gate reads state through the read-only GitHub MCP server (`vibest mcp types github` for the exact tool names), stays silent while work is pending, and returns `done: true` with `send` on a result: all green, a failure, a closed PR or a moved head. Always pass `--expires`. To look after a pull request until it is merged, use the `pull-request` skill, which ships its gate. Example for one wait, not shipped code; write your own for each wait:

  ```js
  // pr-gate.js; args: { owner, repo, n, head }
  const { owner, repo, n, head } = input.args
  const get = (method) =>
    tools.github
      .pull_request_read({ method, owner, repo, pullNumber: n })
      .then((r) => (typeof r === "string" ? JSON.parse(r) : r))
  const [pr, checks] = await Promise.all([get("get"), get("get_check_runs")])
  const runs = checks.check_runs ?? []
  const failed = runs.filter(
    (c) => c.status === "completed" && !["success", "skipped", "neutral"].includes(c.conclusion),
  )
  if (pr.head.sha !== head || pr.state !== "open" || failed.length)
    return {
      done: true,
      send: {
        prompt: `PR #${n}: head ${pr.head.sha}, state ${pr.state}, failed: ${failed.map((c) => c.name).join(", ") || "none"}`,
      },
    }
  if (runs.length === 0 || runs.some((c) => c.status !== "completed")) return null
  return { done: true, send: { prompt: `PR #${n}: every check is green on ${head}.` } }
  ```

  `vibest automation create pr-<n>-checks --every 2m --expires 'in 3 hours' --code-file pr-gate.js --code-args '{"owner":"<o>","repo":"<r>","n":<n>,"head":"<sha>"}'`

- Manage automations:
  - `vibest automation ls` — list automations and their status/run counts.
  - `vibest automation get <id>` — inspect full details, `runCount`, `state`, and schedule.
  - `vibest automation pause <id>` / `vibest automation resume <id>` — pause or resume an automation.
  - `vibest automation run-now <id>` — trigger an immediate run and return its result.
  - `vibest automation update <id> [--at|--every|--cron <when> [--time-zone <zone>]] [--code-file <file name>] [--code-args '<json>'] [--send-to <session>|--run-agent <agent>] [-- '<prompt>']` — change an automation in place; only the given fields change, and the id and history stay. New code is checked like at create, and once it passes the failure count is cleared and a paused automation resumes.
  - `vibest automation remove <id>` — delete an automation.
- Your code automations are yours to keep working. A script is checked against the tools CodeMode offers now when you create it; one that does not fit is refused with the errors. When one of them is paused (its script stopped fitting after an update, it returned an invalid result, or it kept failing), you get a message naming it, why, and the commands to repair it: read the current tools with `vibest mcp types`, fix the code in a file of your codemode folder, and run `vibest automation update <id> --code-file <file name>` without waiting to be asked. The message goes to one party only: the session that created the automation; if that session is archived, the automation's `--send-to` target instead; if neither can take it, the user's attention queue. So when you receive such a message as a target, the repair is yours.
