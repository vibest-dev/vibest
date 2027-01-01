# Plugins

Vibest loads plugins from its home’s plugins folder and from [vibest.json](config.md). A `plugins` entry is a path
(`./`, `../`, `/` or `file://`), a builtin id (`vibest.` is reserved for builtins), or `-id` to remove one. An object entry
is `{ "plugin", "options" }`. `vibest doctor` names entries that did not load. A bad section does not drop the others.
See [PRV1](providers.md) for provider errors and [CM8](codemode.md#cm8-unknown-codemodevibest-keys-are-reported)
for CodeMode settings.

## G1. Listing plugins

`vibest doctor` names on its `Plugins:` line, marked `(yours)`, a plugin from the plugins folder, one folder named in `vibest.json`, one named there by a
`file://` URL whose path has an escaped space, and one single file named there.

## G2. Reloading an edited plugin

Editing a plugin file reloads it without a server restart: `vibest doctor` names the new version, and vibestd is the
same process. A plugin whose teardown fails
is logged as an error with its plugin id and cause, and its edited revision still runs.

## G3. A plugin that fails to load

A plugin that throws while loading, including one whose setup throws instead of returning an Effect, is listed with its
error, and the other plugins, those after it included, stay active.

## G4. A plugin refuses a run

A plugin hook that refuses a run blocks `vibest run` with its reason before any pane or worktree exists: the command
fails and prints the reason. A hook that throws instead of returning an Effect blocks the run the same way, printing
`plugin <id> crashed: <error>`, and counts as a crash of that plugin.

## G5. A routing plugin picks the harness

A plugin can pick the harness for a new `vibest run` that names none; it cannot change `--harness`, `--provider` or `--model`,
nor the harness of a resumed or handed-off session. With nothing chosen the run fails with `NoHarnessChosen`: `defaultVibestHarness` applies only to a bare `vibest` root session ([H7](harnesses.md#h7-there-is-no-built-in-default-harness)). With a
plugin that picks Pi, the run starts a Pi session, `vibest ls` names the plugin (`plugin:<id>`) as the one that decided
the harness (the `routing` field of `vibest ls` and `vibest result`; `vibest
run` itself prints only `{"sessionId":"<session id>",…}`), and the result arrives.

## G6. A built-in plugin changes a harness

vibest's built-in plugin context can change a harness definition, for example the binary it runs: `vibest harness ls`
shows the changed definition as startable, and the next `vibest run` of that harness starts that binary. Removing the
plugin restores the harness. A user plugin cannot: harness definitions are not in the public plugin API.

## G7. A built-in plugin adds a runtime

vibest's built-in plugin context can add a terminal runtime and route an agent to it; the agent starts there and its
result arrives. A user plugin cannot: runtimes are not in the public plugin API.

## G8. A broken edit keeps the running plugin

Editing a plugin into one that fails to import leaves the running revision as it is: vibestd's plugin list (`GET /api/plugin`) shows it active
with the failed revision and its error, and neither it nor the plugins after it are set up again.

## G9. One plugin per target

A plugin folder found in the plugins folder and also named in `vibest.json` is one plugin: vibestd's plugin list (`GET /api/plugin`) lists it
once, active, and it runs with the options from `vibest.json`.

## G10. A plugin folder with a package.json

A plugin folder whose `package.json` maps `exports` loads the file the map names for `./server`, else for `.`, skipping a
file that does not exist, and never a file the map does not export. While a package it imports is not
installed it is listed as failed with the missing package; installing the package into its `node_modules` makes it
active without editing the plugin or restarting vibestd. An `exports` entry that resolves outside the plugin folder is
not loaded, and the plugin is not listed.

## G11. A plugin disabled by a failing transform

A plugin whose transform throws is disabled and listed as failed with the error. A reload caused by another plugin
does not set it up again; editing the plugin itself does.

## G12. A plugin observes the event log's facts

A plugin (the public API's `event.subscribe`) that subscribes to `session.inbox.enqueued`, `session.created`, `session.execution.started` and
`session.execution.completed` gets those facts of a real Pi subagent, in that order, and none it did not ask for. A plugin that
subscribes to every fact gets only public facts (`PublicEvents`: `project.*`, public `session.*`, `session.execution.*` and `session.inbox.*` facts, and `environment.added` / `environment.removed` — excluding `process.*`, `session.execution.allocated`, `session.execution.input.typed`, internal bookkeeping/transport facts, fields such as `processId`, `transferId`, `routing` on `session.created` and `session.handoff.done`, and `target` on `environment.added`, and ephemeral events). After the plugin is edited, the new revision gets the next agent's
facts and the old one gets nothing more.

## G13. A plugin written with Promises

A user plugin takes one of two forms with the same public capabilities: `{ id, effect }` (preferred) or `{ id, setup }`
with Promises, an adapter over the Effect form. A Promise plugin's `session.hook("start.before")` callback routes
`vibest run -- <task>` to a real Pi and `vibest ls` names it as the decider, its `event.subscribe` iterator gets the
agent's `session.execution.completed`, and deleting its file unloads it and runs the cleanup its `setup` returned. A
user plugin in the Effect form runs with only its `Scope` (and vibestd's logger and tracer) in its context: a built-in
service is not reachable from it. A file whose default export is neither form, or that names both `effect` and `setup`,
is listed as failed with
`must export default Plugin.define({ id, effect }) or Plugin.define({ id, setup }) from @vibest/plugin`.

## G14. A builtin plugin can be removed

`"-<id>"` in `vibest.json` removes the builtin plugin with that exact id (for example `"-vibest.runtime-choice"`); `"-*"` and
`"-prefix.*"` never match builtins. The removal counts from the config text as soon as vibestd starts. While user plugins
are still importing, a start is refused with `PluginsNotActive`, naming the plugins still loading, and does not run on
a partial set. Once they are active, `vibest doctor` counts one built-in plugin fewer, and deleting the line brings it back
without restarting vibestd.

## G16. Moving a plugin keeps it running

A plugin is identified by its declared id and the content of its files, not by where the folder is. Moving an unchanged
plugin folder and updating `vibest.json` to the new path does not set it up again; vibestd's plugin list (`GET /api/plugin`) lists it under the
new path. Changing its declared id makes it a new plugin.

## G17. A built-in plugin reads sessions and sends a message

In the built-in plugin context, `session.get` and `session.list` give a session as `Session.Info`, the shape `vibest ls` prints: its
id, title, parent, `state` and its latest execution; `session.status` gives one session's `Session.Status`, what
its agent is observed doing. `session.sentIn` gives how many messages the session sent during an execution: 0 for
a subagent that only replied, 1 for one that ran `vibest send` once. `session.workflowStatus` gives the status of the
session's newest workflow step ([WF1](workflow.md)), or nothing when it has none. `session.send(sessionId, { text, requestId? })` queues a message from the plugin itself: the recipient's model sees it in a
`<vibest-message>` naming the plugin, and the inbox row's sender is the plugin. A repeat with the same `requestId` queues
nothing more, and a message to an archived subagent goes to the session that started it.

## G18. A reminder when a subagent's execution sends nothing

vibest ships the plugin `vibest.report-reminder`, not loaded by default; writing its id `"vibest.report-reminder"` in
`plugins` of `~/.vibest/vibest.json` turns it on. Then, when a subagent's execution completes without the subagent
sending a message, the session that started it receives one message from the plugin ("Message from Vibest ·
vibest.report-reminder") naming the subagent and the execution. A subagent that sent a
message during the execution, a root session, an agent of a workflow ([WF2](workflow.md)), and a failed or interrupted execution get nothing. An execution that
ended while the plugin was not loaded, or while vibestd was restarting, is reported once when it loads: the plugin
checks each session's latest execution then. Without the plugin, nothing is sent. A message the subagent sends to a
session it started in another environment does not count as sending: it is not a report to the session that started it.

## G19. A config file created after vibestd started

Creating `vibest.json` after vibestd is already running loads the plugin file it names, outside the plugins folder,
without a restart: `vibest doctor` names that plugin as yours, and vibestd is the same process. Editing that file
reloads it the same way, and `vibest doctor` lists the new plugin.

## G20. Stopping idle subagents

Vibest ships `vibest.idle-stop`, off by default. Add `"vibest.idle-stop"` to `plugins` in `~/.vibest/vibest.json` to stop
idle subagents as `vibest stop` does (S66), including those started from another computer. The next message resumes a
stopped agent. The default is 30 minutes; `{ "plugin": "vibest.idle-stop", "options": { "idleMinutes": 10 } }` changes
it to ten. The plugin checks every five minutes or every `idleMinutes` if shorter.

It never archives unless you set `archiveHours` to a positive number. For example:

```json
{ "plugin": "vibest.idle-stop", "options": { "archiveHours": 24 } }
```

With this setting, a subagent, even a stopped one, is archived once it has been idle for those hours, unless one of its
issues is still open. When it has issues, the last one must also have been done or canceled for those hours. Vibest uses
the issue's last update time, so editing a closed issue restarts the wait. An open question or attention item
prevents archiving. The archive is permanent and follows the same worktree rules as `vibest archive` (S6).

A subagent started from another computer is stopped but never archived, because this computer does not receive the
issue it may have on the other one ([M16](environments.md#m16-a-session-belongs-to-the-environment-that-runs-it)).
The lasting session of an automation that is not done (`--agent <agent>`, [AUTO3](automation.md)) is also stopped when
idle, never archived.

The plugin neither stops nor archives a session that no agent started, with a running or queued turn, with a message
waiting to or from it, or with an open workflow step ([WF2](workflow.md)). It checks for activity again before acting.
Both actions name the plugin in the log. Neither sends a message. The plugin keeps no state of its own.

## G21. Tool calls are guarded with `tool.hook("experimental.execute.before")`

The built-in `vibest.guard` checks shell calls for attempts to change or clear `VIBEST_SESSION_ID` when running `vibest`,
invoke the internal `harness hook` command directly or access `vibest.sock` with a socket or HTTP tool. Other commands are allowed
unless a plugin refuses them.

A built-in plugin receives `{ session: { sessionId, agent, projectId, projectDir, directory }, tool, input, cwd }`.
The experimental public hook gives user plugins only `sessionId`, `agent` and `directory` in `session`. Either can return
`ToolRefused({ reason })`; the harness receives that reason. `GET /api/plugin` counts `calls` and `refused` for each plugin.

## G22. A failure escaping a plugin does not stop vibestd

In the Promise form, a rejection that nothing handles, such as one thrown inside a plugin's
`void (async () => { ... })()` loop, is caught at the process boundary: vibestd keeps running, logs it, and when the
rejection came from a plugin's own code or from a call it made through its context, counts it in that plugin's
`crashed` with `lastError` "unhandled rejection: ...". In the Effect form, a fiber forked into the plugin's scope that fails while nobody joins it (for
example a `Stream.runForEach` forked with `Effect.forkScoped`) is the plugin's own failure: vibestd logs it naming the
plugin and counts it once with `lastError` "fiber failed: ...". A failure the plugin observes (caught, joined, or a
hook callback's own result) is not counted by this. `vibest doctor` shows the error beside the plugin,
which stays active.

## G23. Test fixtures with the built-in context load only from the listed folders

The E2E world's test switch (`.agents/rules/testing.md` rule 6) gives the built-in plugin context and the internal
modules (`@vibest/plugin/builtin`, `@vibest/plugin/host`) only to plugin files under the folders it lists; a plugin
file anywhere else is loaded as a user plugin with the public modules (`@vibest/plugin`, `effect`): one in the Effect
form loads, and one that imports `@vibest/plugin/builtin` fails to load. A listed folder that does not exist is
skipped.

## G24. A plugin asks a decision model

`context.experimental.generate.decisions(request)` gives a user plugin what `experimental.generate.decisions`
([PRV3](providers.md#prv3-experimentalgeneratedecisions)) answers over HTTP: the same request, answer and errors, sent
with the key saved by `vibest auth`, which the plugin does not see. Working means a `session.hook("start.before")`
callback asks a decision model and picks the harness from its answer, and one that stops waiting for a late answer ends
the request and leaves the start as it was requested.
