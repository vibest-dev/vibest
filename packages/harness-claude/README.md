# @vibest/harness-claude: the vibest Claude Code plugin

One ordinary Claude Code plugin, one hooks module. Every call to vibest is an HTTP request from `$.http.fetch` to
vibestd's unix socket `<VIBEST_HOME>/vibest.sock`; the plugin runs no `vibest` process.

- `turn.complete` posts each main-loop execution end to `/api/hook/claude/execution-end` with its `reason`, the answer and the
  current Claude session id. vibest maps the reason: `answer` is the result as it is; `aborted` is an interrupted
  (failed) result when the person pressed Esc, and nothing when `vibest interrupt` (or remove, archive) stopped the
  execution; `refusal` and `error` are failed results. A subagent's loop (`agentId` set) reports nothing. For the
  root session vibestd records only the conversation id.
- `prompt.submit` posts a worker's prompt with its `origin.kind` to `/api/hook/claude/prompt`; vibest keeps only what
  the person submitted (`composer`, or `bridge` for Remote Control).
- `tool.call` posts each tool call, a subagent's included, to `/api/hook/claude/guard` and returns `{ deny }` when vibest
  refuses it. It tries for 2 s, then again after 100, 300 and 900 ms; when nothing answers, the call is refused.
- The **inbox**: while the session is idle, the module asks `/api/inbox/wait`; vibestd holds that request until a batch can be
  taken or 25 s pass (under Claude Code's 30 s fetch limit), and the module asks again at once, so an idle session makes two
  or three requests a minute. When the answer is `ready` and the session is still idle, it takes the batch with
  `/api/inbox/take`. Idle comes from the turn lifecycle: no main-loop turn between `turn.start` and `turn.complete`, and no
  prompt the person typed over a running turn that has not started its own turn yet. Such a prompt is reported when its
  turn starts (matched by its text in `turn.start`), so its execution and reply are its own; an Esc (`aborted`) puts
  queued prompts back in the box and forgets them, and a queued prompt whose turn has not started 5 s after the turn it
  waited behind ended (the person took it back to edit) is forgotten too. A prompt typed while idle holds the inbox from
  its submit until its turn has started, so no batch is taken while that prompt is still entering. Reports to vibestd go out one at a time, retries
  included, so a turn's end always arrives before the next prompt. The module claims a batch only while idle, so a claimed batch never waits
  behind a queued turn. While a turn runs it asks with `{ turn: true }` and takes only steered messages; such a batch is submitted
  at once with `wait: false` (Claude Code 2.1.333), which enters the running turn at its next step and interrupts nothing. A batch comes with its row ids,
  the two-line form (`Message from @General · <title> (<id> on <uuid>)` then the first line; a notice is `Message from Vibest`, a user send is `Message from You`) and its full text. The line is submitted with
  `$.prompt.submit` from the AbovePrompt `ui.render` hook, one batch per draw, and this module's own `prompt.submit`
  hook attaches the full text as context. This module's own `prompt.submit` hook reports the batch accepted
  (`{ type: "accepted", messageIds }`, the body every vibest integration writes) before the prompt goes on, or, for a batch submitted over a
  running turn, when its own turn starts; vibestd answers the execution the batch opened, and the turn's end report
  names it. A
  `drop` (Claude refuses a plugin's submit after the person pressed Esc, until someone types) is reported with
  `refused: true`; vibestd returns the rows to the queue and types only `vibest: you have new messages [<id>]` (a random 6-character id it keeps for the session), and the module
  stops asking until a turn starts. When `$.prompt.read` shows a draft in the box (any text but the last prompt the
  person sent, which Claude can put back after an Esc), the report adds `draft: true` and vibestd types nothing; the
  module reads the box again every second while it waits, and asks for the messages again once the draft is gone. A
  `prompt.edit` hook would tell it at once, but it would run on every key the person types. When a `composer` or
  `bridge` prompt is the wake line, the module takes with `{ wake: <id> }`; vibestd answers every pending message once, only for the id it typed, and their text is attached
  as context and reported accepted; the line itself is not reported as a prompt the person typed. Any other prompt takes nothing. The submit has to come from inside a hook's call stack: a
  submit from a clock callback would skip this module's own `prompt.submit` hook as re-entry. The render hook awaits
  the submit before it returns: Claude Code reads the call against the hooks still running when it arrives, and under
  load a hook that returned at once had often settled first, so its own `prompt.submit` hook was skipped the same way
  and the line went out without its full text. Full texts wait for `prompt.submit` for at most the last 100 lines. When the submitted text already ends with the full content, that content is not attached again. Using the AbovePrompt render hook as a place to submit from is undocumented; E2E covers it.

Reports (execution end, prompt) retry in the background after 1, 2, 4, 8, 15 and 30 s while vibestd does not take them.
A failed report never blocks or continues a stopped execution. Five failed waits in a row put "vibestd unreachable" on the
status line. `Session.Ready` goes with Claude Code's own pid, read as the `$PPID` of a command the module runs, since
a restart signals that process. A failed hook is skipped unless its handler answers, so outside vibest every listener
answers with a pass. The tool arguments sent to the guard are the `tool.call` input without its reserved keys
(`tool`, `tool_use_id`, `consent`, `agentId`).

Every request carries the session headers from `@vibest/protocol` `sessionHeaders`: protocol, `VIBEST_SESSION_ID`,
the current Claude session id, the harness name `claude`, the cwd and the plugin version; vibestd takes the project from
the session. Paths carry no version; the only one is `PROTOCOL` in the `vibest-protocol` header. vibestd refuses a
request with an unknown session (404), a wrong project id (403) or another protocol (409). A 409 body holds
vibestd's protocol and version, a message and the command to run (`action`); the plugin puts them on the status line
until a request goes through again, and the guard still refuses each tool call, giving them as the reason.

It ships inside `@vibest/cli` and is loaded only into the Claude sessions vibest starts (see Use).

## Build

This package is private: the plugin is published as part of `@vibest/cli`, whose build writes it to
`packages/cli/dist/harnesses/claude` (`script/build-harnesses.ts`).

    bun script/build.ts <outdir> <version>  # the complete plugin directory in <outdir>

The plugin directory holds exactly:

- `.claude-plugin/plugin.json`, generated: `src/manifest.json` with `version` set to the version the build is given (`@vibest/cli`'s).
- `hooks/hooks.json`: `"modules": ["./register.mjs"]` only. No command-hook map and no shell wrapper.
- `hooks/register.mjs`, generated: a single ES module with no imports. It bundles `src/plugin.ts` with the header
  helper it imports from `@vibest/protocol`; the build inlines the package version as `VIBEST_VERSION`. Prebuilt JS is a delivery choice; Claude Code can also load TypeScript hooks modules.
- `README.md`, `LICENSE` and `NOTICE`.

`$.plugin` has no version, so the build inlines it. Bun writes each module's path relative to the working directory
into the bundle, so the build pins the working directory and the bytes do not vary.

The generated files are ignored by Git.

## Use

The launch side (arguments, models, resume, subscription reading) is the `claude` harness definition, added by the
builtin plugin `vibest.harness-claude` in `packages/plugin-harnesses`; this package is only what runs inside Claude.

Nothing to install. vibest starts each Claude session (and a Claude root session) with
`claude --plugin-dir <@vibest/cli>/harnesses/claude`, which loads the plugin for that session only. vibest writes
nothing into `~/.claude`. Plain `claude` sessions never load it, and in a Claude process without
`VIBEST_SESSION_ID` every listener returns `next` and sends nothing.

**Launch.** Claude's trust and bypass menus are answered in the pane, one key at a time (Down until the accept option is
under `❯`, then Enter), because the trust menu preselects "No, exit" and no flag skips it. The project folder is granted
with `Read(//<dir>/**)` and `Edit(//<dir>/**)`: Claude matches file tools only against Read and Edit rules (an Edit rule
covers Write), and `//` starts an absolute path. The models come from the stream-json `initialize` control request under
`--safe-mode`, so no hooks or plugins run; `--bare` would skip OAuth and return a short list. A subagent is resumed with
`--resume` once Claude has taken an input in that conversation; before that it starts with `--session-id`.

**Why these hooks.** The module listens to `turn.complete` and `prompt.submit`, not `Stop` and `UserPromptSubmit`: Claude fires
no `Stop` for an execution stopped with Esc, and `prompt.submit` names where the prompt came from.

**Mods are not sandboxed.** The module is code that Claude Code runs in its own process with your permissions. What it
does is narrow: POST to the fixed vibestd socket and submit the inbox line as a prompt. Its `tool.call` listener only
refuses; it registers no `tool.check` approval and changes no permission or policy setting. A module that does not
load guards nothing: vibest's `--settings` only grants the project folder, so the guard rules hold only while this
module runs.

**`/clear`.** Claude Code 2.1.316 changes `$.session.id()` on `/clear`, fires `session.end` for the old id and no new
`session.start`; the wait loop keeps running. The plugin therefore has no `session.end` handler and sends the
current id on every request, and vibestd records the new id on the next request.

**Loading gate.** Claude Code statically analyzes a hooks module before loading it: `register` stays a top-level
`function` declaration and each hook passes `$` only to the top-level `nativeHost`. Hooks modules must be enabled for
non-builtin plugins (in 2.1.309 the rollout flag `tengu_plugin_hooks_modules` and accepted workspace trust); the plugin
does not read or change either. The AbovePrompt drain needs an interactive UI: under `claude -p` nothing is delivered.

## API source

`src/plugin.ts` imports types from `claude-code`. Those declarations are not in this repository. `bun scripts/prepare-claude-types.ts`,
which `pnpm run typecheck` runs before the plugin project (`tsconfig.check.json`), writes an ignored cache at
`packages/harness-claude/.cache/claude-code.d.ts`. A cold cache needs network access to GitHub.
It reuses that file only when its SHA-256 is `182706f36df66d3d25a204b994f1c1a0d704a7069f6a3888735e29b290e328cd`, including a copy placed there by hand for offline use. Otherwise it fetches
`https://raw.githubusercontent.com/anthropics/claude-code/e57d9b7ab960f16828911520e991df989ca2c3f1/mods/types/claude-code.d.ts` and keeps the result only when that checksum matches.
The pin is anthropics/claude-code `e57d9b7ab960f16828911520e991df989ca2c3f1`, `mods/types/claude-code.d.ts`. The file's own
"Written by Claude Code 2.1.277" header is stale and does not date that pin. Upstream marks the file all rights reserved
under Anthropic's commercial terms. This repository does not assert permission to redistribute it, and a missing or
unverified cache fails typecheck instead of skipping the plugin project. The cache was not produced by running Claude or `/plugin-types`.

The listeners are `session.start`, `turn.start`, `ui.render` (AbovePrompt), `turn.complete`, `prompt.submit` and `tool.call`. Native
calls stay in `register` or the top-level `nativeHost`: `$.http.fetch`, `$.session.cwd`, `$.session.id`, `$.env.get`,
`$.prompt.submit`, `$.prompt.read`, `$.clock.after`, `$.ui.invalidate`, `$.ui.status`.

Hooks modules are early access and may change between releases. `claude plugin validate` and `claude plugin test` have
not been run on this revision. The E2E check I4 loads it with `--plugin-dir` into a real Claude: the guard refuses and the
execution end reports.
