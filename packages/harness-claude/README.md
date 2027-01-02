# @vibest/harness-claude: the vibest Claude Code plugin

One ordinary Claude Code plugin, one hooks module. Every call to vibest is an HTTP request from `$.http.fetch` to
vibestd's unix socket `<VIBEST_HOME>/vibest.sock`, but for the `PermissionRequest` command hook: it runs `vibest` to ask
the clients for the person's answer, and the module runs the same command for a subagent.

- `turn.complete` reports each main-loop execution end, including a root session's, to `/api/hook/claude/execution-end`.
  The plugin sends the reply and maps `aborted` to `interrupted` for both Esc and `vibest interrupt`. Refusals and errors
  report failures. Claude subagent loops (`agentId` set) do not report execution ends.
- The plugin filters `prompt.submit` by origin locally. It reports human input (`composer` or `bridge`) as
  `{ type: "input", text }` to `/api/hook/claude/prompt` and acknowledges the launch prompt by execution ID. When no turn
  has started 60 s after `ready`, it reports that execution as failed, forgets its ID and takes waiting messages again:
  Claude can leave the launch prompt in its input box. A command that starts no turn brings no `prompt.submit` either, but
  `command.run` when Claude runs it: after the 60 s that execution is reported as completed. A launch that is `/compact`
  ends when the compaction does, however long it takes: completed, or failed with its reason.
- `session.compact` reports a main-loop compaction's start and end as `{ type: "compaction", running }` to
  `/api/hook/claude/prompt`: a message waiting for it to end is not late.
- A main-loop `turn.start` that none of these reports came before is a turn Claude starts by itself, such as after a
  background helper has ended. The plugin reports it as `{ type: "started" }` and its end with `own: true`, so vibestd
  records its reply and sends nobody a message.
- `tool.call` posts each tool call, a subagent's included, to `/api/hook/claude/guard` and returns `{ deny }` when vibest
  refuses it. It tries for 2 s, then again after 100, 300 and 900 ms; when nothing answers, the call is refused.
- **Requests to the person.** `PermissionRequest` in `hooks/hooks.json` runs beside Claude's open dialog, for a permission,
  a question (`AskUserQuestion`) and a plan (`ExitPlanMode`). It posts the request to `/api/hook/claude/request` and waits;
  vibestd answers with the hook output for the person's choice, and Claude closes the dialog. It is a command hook because
  Claude takes no answer to a question or a plan from a module's own `classic.PermissionRequest`, and it waits up to three weeks;
  while vibestd restarts it asks again every second. When the person answers in the terminal instead, the module tells vibestd: `tool.check` keeps each
  call that Claude asks about, and `tool.run` or the end of `tool.call` posts it as `{ type: "settled" }` with the agent that made it. The waiting hook
  then ends without output. No matcher names `ExitPlanMode`, since that changes how Claude shows a plan.
- **Requests of Claude's own subagents.** For a subagent in the background Claude shows its dialog only once every
  `PermissionRequest` hook has ended (seen in 2.1.358), so the command hook gets no answer for a subagent (`agent_id`) and
  ends at once. The module asks the clients instead: its `classic.PermissionRequest` hook runs the same
  command with `type: "asked"` added and lets the dialog open. When a client answers first, the `tool.call`
  hook calls `next` again and `classic.PermissionRequest` answers that second try. Claude keeps the first dialog open until
  the call has ended, and `tool.run` refuses a late yes there. The person's own
  `PreToolUse` hooks run again for the second try. A subagent's plan is answered in the terminal alone.
- **Auto mode.** `tool.judge` fires before Claude asks its classifier. What the classifier blocks becomes a question to the
  person, and so does a call that Claude Code itself calls a possible dangerous removal, whatever the classifier says: the
  module knows it by Claude's words in the reason that `tool.check` heard, and keeps no list of commands. Where that reason
  only lists the parts of a command that need approval, the module asks Claude about each with `$.tool.check`. What another
  mod blocks stays blocked. The launcher sets `CLAUDE_CODE_DISABLE_DANGEROUS_RM_TIMEOUT`, without which Claude ignores a
  hook's yes to such a removal in auto mode and refuses it after two minutes. Alone that variable would leave the removal
  to the classifier, so the `SessionStart` hook takes it out of Claude's shell commands: a `claude` started there has no
  such module. Claude reads it only when it starts, so where the module does not load it stays set, and the
  classifier decides such a removal.
- The **inbox**: while the session is idle, the module asks `/api/inbox/wait`; vibestd holds that request until a batch can be
  taken or 25 s pass (under Claude Code's 30 s fetch limit), and the module asks again at once, so an idle session makes two
  or three requests a minute. When the answer is `ready` and the session is still idle, it takes the batch with
  `/api/inbox/take`. Idle comes from the turn lifecycle: no main-loop turn between `turn.start` and `turn.complete` (a
  subagent's turns carry an `agentId` and do not count), and no
  prompt the person typed over a running turn that has not started its own turn yet. Such a prompt is reported when its
  turn starts (matched by its text in `turn.start`), so its execution and reply are its own, also after an Esc
  (`aborted`), when Claude starts the queued prompt at once. A queued prompt whose turn has not started 5 s after the
  turn it waited behind ended (Claude read it inside that turn, or the person took it back to edit) is forgotten, and a
  batch that waited in the plugin is then submitted. A prompt typed while idle holds the inbox from
  its submit until its turn has started, so no batch is taken while that prompt is still entering. Reports to vibestd go out one at a time, retries
  included, so a turn's end arrives before the next prompt. Ordinary batches are taken only while idle.
  During a turn the plugin takes only steered messages with `{ turn: true }` and submits them
  at once with `wait: false` (Claude Code 2.1.333), which enters the running turn at its next step and interrupts nothing. A batch comes with its row ids,
  the lines to show and its full text. A session's message shows as `Message from @General · <title> (<id>)` alone; a notice is `Message from Vibest` and a user send is `Message from User`, each with the first line of its text below. The lines are submitted with
  `$.prompt.submit` from the AbovePrompt `ui.render` hook, one batch per draw, and this module's own `prompt.submit`
  hook attaches the full text as context. The plugin acknowledges a batch with `{ type: "accepted", messageIds }`
  and uses the execution ID returned by vibestd in the end report. A `drop` (Claude refuses a plugin's submit
  after the person pressed Esc, until someone types) is reported with
  `refused: true`; vibestd returns the rows to the queue and types only `vibest: you have new messages [<id>]` (a random 6-character id it keeps for the session), and the module
  stops asking until a turn starts, and an answer to a wait it had already opened takes nothing. When `$.prompt.read` shows a draft in the box (any text but the last prompt the
  person sent, which Claude can put back after an Esc), the report adds `draft: true` and vibestd types nothing; the
  module reads the box again every second while it waits, and asks for the messages again once the draft is gone. A
  `prompt.edit` hook would tell it at once, but it would run on every key the person types. When a `composer` or
  `bridge` prompt is the wake line, the module takes with `{ wake: <id> }`; vibestd answers every pending message once, only for the id it typed, and their text is attached
  as context and reported accepted; the line itself is not reported as a prompt the person typed. Any other prompt takes nothing. The submit has to come from inside a hook's call stack: a
  submit from a clock callback would skip this module's own `prompt.submit` hook as re-entry. The render hook awaits
  the submit before it returns: Claude Code reads the call against the hooks still running when it arrives, and under
  load a hook that returned at once had often settled first, so its own `prompt.submit` hook was skipped the same way
  and the line went out without its full text. The plugin has one submit under way at a time and its `prompt.submit` hook attaches that batch's text, so messages that show the same line are never mixed up. When the submitted text already ends with the full content, that content is not attached again. Using the AbovePrompt render hook as a place to submit from is undocumented; E2E covers it.

Reports (execution end, prompt) retry in the background after 1, 2, 4, 8, 15 and 30 s while vibestd does not take them.
After five failed waits the status line says that vibestd does not answer and the plugin is still trying.
`hook.ready` reports Claude Code's pid when available, read as the `$PPID` of a command the module runs,
since a restart signals that process. Outside a Vibest session every listener
answers with a pass. The tool arguments sent to the guard are the `tool.call` input without its reserved keys
(`tool`, `tool_use_id`, `consent`, `agentId`).

The plugin sends `sessionHeaders` from `@vibest/protocol`. A 409 shows the response message or error on the
status line, with a fallback restart instruction. [Protocol matching](https://github.com/vibest-dev/vibest/blob/main/.agents/rules/protocol-versioning.md)
exempts execution ends so an older integration can finish reporting after a server upgrade.

## Build

This package is private: the plugin is published as part of `@vibest/cli`, whose build writes it to
`packages/cli/dist/harnesses/claude` (`script/build-harnesses.ts`).

    bun script/build.ts <outdir> <version>  # the complete plugin directory in <outdir>

The plugin directory holds exactly:

- `.claude-plugin/plugin.json`, generated: `src/manifest.json` with `version` set to the version the build is given (`@vibest/cli`'s).
- `hooks/hooks.json`: `"modules": ["./register.mjs"]` and the `SessionStart` and `PermissionRequest` command hooks.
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
under `❯`, then Enter), because the trust menu preselects "No, exit" and no flag skips it. The launcher adds the
project folder and, when supplied, the scratchpad to `--settings` and grants `Read(//<dir>/**)` and `Edit(//<dir>/**)`
via `--allowedTools`. An Edit rule covers Write. The models come from the stream-json `initialize` control request under
`--safe-mode`, so no hooks or plugins run; `--bare` would skip OAuth and return a short list. A subagent is resumed with
`--resume` once Claude has taken an input in that conversation; before that it starts with `--session-id`.

**Editing an earlier message.** A `rewind` order loads the session with only the rows ahead of that message
(`$.session.load`), from a clock callback: a rewind inside `ui.render` aborts the hook. Claude Code cuts only ahead of a
message submitted as the person, so the person's own messages are submitted with `asUser`.

**Why these hooks.** The module listens to `turn.complete` and `prompt.submit`, not `Stop` and `UserPromptSubmit`: Claude fires
no `Stop` for an execution stopped with Esc, and `prompt.submit` names where the prompt came from. `turn.step` passes every
chunk on unchanged and reports the text the main loop writes, and of its thinking only that it thinks. It is added in
`session.start`, not in `register`: a name Claude does not know in `register` refuses the whole module, and the guard with
it. There it costs only the live text. `tool.judge` stands in `register` all the same: Claude Code 2.1.333 never calls one added later.

**Mods are not sandboxed.** Claude Code runs this module in its own process with your permissions. The module's
`tool.call` listener can refuse calls but grants no approvals; the `PermissionRequest` hook passes on only what the person
answered. If the module does not load, the guard does not run.

**`/clear`.** Claude Code 2.1.316 changes `$.session.id()` on `/clear`, fires `session.end` for the old id and no new
`session.start`; the wait loop keeps running. The plugin therefore has no `session.end` handler and sends the
current id on every request, and vibestd records the new id on the next request.

**Loading gate.** Claude Code statically analyzes a hooks module before loading it: `register` stays a top-level
`function` declaration and each hook passes `$` only to the top-level `nativeHost`. Hooks modules must be enabled for
non-builtin plugins (in 2.1.309 the rollout flag `tengu_plugin_hooks_modules` and accepted workspace trust); the plugin
does not read or change either. The AbovePrompt drain needs an interactive UI: under `claude -p` nothing is delivered.

## API source

`pnpm run typecheck` runs `script/prepare-claude-types.ts` before checking
`src/plugin.ts`. The script pins the upstream revision and SHA-256. For offline use, supply the matching file at
`.cache/claude-code.d.ts`. Otherwise the script fetches it from GitHub. A missing or unverified file fails typecheck.

The declarations are not in this repository. Upstream reserves all rights under Anthropic's commercial terms;
this repository does not assert permission to redistribute them.
