# @vibest/plugin

**Experimental.** This API may change in any release, without aliases or a deprecation period, until vibest declares it
stable.

The authoring API for vibest plugins. vibestd provides this module and `effect` to a plugin when it loads it, so a
plugin imports both normally and bundles neither.

## A plugin

A plugin is an id and an effect (`@vibest/plugin/builtin`), or an id and a Promise `setup` (`@vibest/plugin`). The effect
runs once per load in the plugin's own scope; everything it registers lasts until the plugin is unloaded or reloaded.

```ts
import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"

export default Plugin.define({
  id: "my-plugin",
  effect: (context) => Effect.void,
})
```

Or write it with Promises: `setup` gets the same context with Promises (hook callbacks return a value or a Promise and
refuse by throwing `SessionRefused` or `ToolRefused`; `event.subscribe` is an `AsyncIterable`) and may return a cleanup that runs when the
plugin unloads.

```ts
import { Plugin } from "@vibest/plugin"

export default Plugin.define({
  id: "my-plugin",
  setup: async (context) => {
    await context.session.hook("start.before", async (event) => {
      if (event.prompt.startsWith("ask:")) event.harness = "pi"
    })
    return () => console.log("unloaded")
  },
})
```

Drop the file into `$VIBEST_HOME/plugins/`, or add the file or a folder (`index.ts`, or a `package.json` with `exports`) to `plugins` in `vibest.json`. `context.options` holds the
options its entry gives (`{ "package": "./my-plugin", "options": { … } }`); they reload live. Vibestd's plugin list (`GET /api/plugin`)
lists every plugin, builtins first, with its status and counters.

## Context

| Member                | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options`             | the plugin's options                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `session.hook`        | intercept `agent.choose` (once per new session whose caller named no agent, on the machine that starts it, with `directory`, `parentSessionId`, `prompt`, `files` and `issues`; assign `agent` to choose it; refuse with `SessionRefused`; an agent the caller named is final and this hook is not asked), `start.before` (read `agent`; assign `prompt`, `harness`, `provider`, `model`, `machine` (a machine name), `runtime` to change; refuse with `SessionRefused`; read `harnesses`, each loaded harness as `Session.HarnessInfo` (`harnessId`, `status` with `type: "available"` when it can start); `files`, the absolute paths of the files attached with `vibest run --file`; `issues`, the `{ ref, title }` of the issues the session is on; and `handoff: { from }`, the harness, provider and model it leaves, when `vibest handoff` or `session.handoff` asks for a new harness) and `tool.execute.before` (receives a frozen `{ session: { sessionId, agent, projectId, projectDir, directory }, tool, input, cwd }` event; refuse with `ToolRefused`) |
| `agent.transform`     | add agent definitions (`add`) or report a file that is not one (`invalid`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `machine.hook`        | `("connect.after"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | "remove.after", callback, { runtime? })`: called after vibest connects or removes another machine, with that machine as `Machine.Info`, the shape `vibest machine ls` prints (`name`, `machineId`, `target`, `status`, `runtimes`, each runtime `{ runtime, status, reason?, link? }`); answers its notes (`{ message, fix? }`); with `runtime` it runs only for that runtime's connects and removes; 30 s each, every subscriber runs |
| `runtime.transform`   | add, change or remove `Runtime.RuntimeDefinition`s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `harness.transform`   | add, change or remove `Harness.HarnessDefinition`s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `subscription.report` | replace one `(harness, provider)` row's usage limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `session.list`        | the running sessions and those waiting to start, each as `Session.Info`, the shape `vibest ls` prints: `sessionId`, `projectId`, `parentSessionId`, `title`, `agent`, `to` (outgoing linked sessions as `SessionRef { sessionId, machine? }`), `state` (`waiting`, `running`, `idle`, `stopped`, `archived`), `activeAt` (when it last did anything), `execution` (the open or latest execution: `executionId`, `outcome`, null while it runs, `summary`, `endedAt`) and the rest of that shape                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `session.get`         | one session by id as `Session.Info`, or `undefined`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `session.status`      | one session by id as `Session.Status`: `status` (what its agent is observed doing), `finishedTurns` and `git`; it reads the terminal and the worktree, or `undefined`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `session.sentIn`      | `(sessionId, executionId)`: how many messages the session sent during that execution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `session.send`        | `{ to, text, request? }`: queue a message from this plugin (shown "Message from Vibest · <plugin id>"); one to a session that ended goes to the nearest running session above it on this machine; a repeat of `request` queues nothing; fails with `SessionSendFailed`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `session.stop`        | `(id, { idleSinceAt? })`: stop a running session as `vibest stop` does (recorded as stopped by this plugin): its harness ends and its terminal closes, its worktree and messages stay, and the next message resumes it; with `idleSinceAt` only if it did nothing after that time and nothing waits; answers whether this call stopped it, so a session that is not running, including one still waiting to start (archive cancels that), answers `false`; root sessions and archived sessions fail with `SessionStopFailed`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `session.handoff`     | `(id, { harness?, provider?, model? })`: hand a session over to another harness, provider or model as `vibest handoff` does (recorded as this plugin); the session id, links and inbox stay; answers the message; a refusal or a failed start fails with `SessionHandoffFailed` and changes nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `event.subscribe`     | a `Stream` of the event log's public facts (`PublicEvents`: `project.*`, `session.*` including `session.execution.*` and public `session.inbox.*`, and `machine.added` / `machine.removed`, excluding `process.*`, internal bookkeeping/transport facts, and ephemeral events; `project.created`, `project.moved` and `project.repositories.changed` carry `repositories` as `{ path, url }`, `url` being `remote.origin.url` as git prints it, while the normalized `identity` appears only on the HTTP project rows) delivered as `Event.Payload` (`{ id, type, created, durable, data }`) after they commit, all or only the `types` asked for; run it with `Effect.forkScoped`                                                                                                                                                                                                                                                                                                                                                                                    |

**Hooks** run in plugin order; each callback gets the event, changes it by assigning to its fields, and has 5 seconds. A callback that times out or fails changes nothing. **Transforms** take a synchronous
editor (`add`; the harness editor also has `update`) and apply in registration order, so a later plugin sees and may
change what earlier ones, builtins included, defined. Load effectful data before registering a transform. A transform that throws fails the whole plugin and removes what it registered.

`hook` and `transform` return a `Registration`. Its `dispose` removes it early (a second call does nothing); the
plugin's scope disposes the rest when it unloads, and removing a transform restores the definitions it changed.

## A runtime plugin

A runtime is where agents' terminals live. Its definition has an `id`, the required members (`status`, `events`,
`open`, `send`, `read`, `process`, `close`) and optional ones, and an optional `caller`: the environment variables its
terminals set, so `vibest` started in one of them runs there.

```ts
import { Plugin, Runtime } from "@vibest/plugin/builtin"
import { Effect } from "effect"

declare const mine: Omit<Runtime.RuntimeDefinition, "id" | "caller">

const definition: Runtime.RuntimeDefinition = {
  ...mine,
  id: "mine",
  caller: { env: ["MINE_TERM"], terminal: (env) => Effect.succeed(env.MINE_TERM) },
}

export default Plugin.define({
  id: "runtime-mine",
  effect: (context) => context.runtime.transform((editor) => editor.add(definition)).pipe(Effect.asVoid),
})
```

Keep stable references in runtime definitions: build the definition (and any function you put in it with `update`)
once, outside the transform, because every registry commit runs all transforms again, and a member that is a new
inline arrow each time makes vibest treat the runtime as replaced (a `runtime.reset` and a `machine.connect.after` per connected
machine).

`runtimeContract(definition, { cwd })` from `@vibest/plugin/testing` checks a definition against a real local
instance.

## A harness plugin

A harness is a coding-agent CLI. The builtin ones (`pi`, `claude`, `opencode`, `agy`, `grok`) are plugins too, so a plugin may add a
harness or change one:

```ts
import { Plugin } from "@vibest/plugin/builtin"
import { Effect } from "effect"

export default Plugin.define({
  id: "claude-wrapper",
  effect: (context) =>
    context.harness
      .transform((editor) =>
        editor.update("claude", (definition) => {
          definition.binary = "claude-wrapper"
        }),
      )
      .pipe(Effect.asVoid),
})
```

## Stability

The plugin API is experimental, like every vibest API until vibest declares one stable: it may change in any release,
without aliases or a deprecation period. Each release lists what broke and how to migrate under "Breaking changes" in
[CHANGELOG.md](../../CHANGELOG.md).
