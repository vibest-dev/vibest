# Vibest plugin API

This guide covers the public `@vibest/plugin` API. Vibest uses a separate, unpublished context for built-in integrations.

**Status.** No Vibest API is declared stable yet (see "What is promised" below). Members marked _stable_ are the ones
Vibest means to keep; members under `experimental` may change or go in any release without notice.

## A plugin

A plugin is a module whose default export is `Plugin.define(...)` in one of two forms with the same capabilities:
the Effect form `{ id, effect }`, which vibest prefers, or the Promise form `{ id, setup }`. Exactly one of `effect`
or `setup` is required: both together, or neither, is refused by `Plugin.define` and by the loader. The Promise form is
built on the Effect form: every member, type, hook name and check on this page is the same in both, only the way a
result comes back differs.

### The Effect form

```ts
import { Plugin } from "@vibest/plugin"
import { Effect } from "effect"

export default Plugin.define({
  id: "my-plugin",
  effect: (context) =>
    Effect.gen(function* () {
      yield* context.session.hook("start.before", (event) =>
        Effect.sync(() => {
          if (event.harness !== undefined || event.provider !== undefined || event.model !== undefined) return
          if (event.prompt.startsWith("ask:")) event.harness = "pi"
        }),
      )
      yield* Effect.addFinalizer(() => Effect.log("unloaded"))
    }),
})
```

```ts
interface Plugin {
  readonly id: string
  readonly effect: (context: Context) => Effect.Effect<void, never, Scope.Scope>
}
```

- `effect` returns an Effect (write `effect: (context) => Effect.gen(...)`, never an `async` function); anything else
  fails that plugin with "effect must return an Effect". It runs once per load and has 5 seconds; an effect that does
  not finish by then fails that plugin with "setup timed out", and the other plugins and vibestd go on. Its `Scope` lasts until the plugin is unloaded or reloaded: what it
  registers, the finalizers it adds and the fibers it forks with `Effect.forkScoped` end then.
- The only service in a plugin's context is that `Scope` (with vibestd's logger and tracer). A plugin that asks for
  any other service does not typecheck, and at run time it does not find one, whatever it imports.
- Fork long-running work (a loop over `event.subscribe`, a poller) with `Effect.forkScoped`, so unloading the plugin
  stops it. Such a fiber that fails while nobody joins it is the plugin's own failure: vibestd keeps running, logs it
  naming the plugin, and counts it once in `crashed` with `lastError` "fiber failed: ...", which `vibest doctor` shows.
  A failure the plugin observes (joined, caught, or the result of its setup or of a hook callback) is not counted again.

### The Promise form

```ts
import { Plugin } from "@vibest/plugin"

export default Plugin.define({
  id: "my-plugin",
  setup: async (context) => {
    await context.session.hook("start.before", (event) => {
      if (event.harness !== undefined || event.provider !== undefined || event.model !== undefined) return
      if (event.prompt.startsWith("ask:")) event.harness = "pi"
    })

    return () => console.log("unloaded")
  },
})
```

```ts
interface PromisePlugin {
  readonly id: string
  readonly setup: (context: PromiseContext) => Promise<Cleanup | void> | Cleanup | void
}

type Cleanup = () => Promise<void> | void
```

- `setup` runs once per load and has 5 seconds; a `setup` that does not settle by then fails that plugin with "setup
  timed out", and the other plugins and vibestd go on. What it registers lasts until the plugin is unloaded or reloaded. The
  `Cleanup` it may return runs when the plugin unloads.
- A rejection nothing handles (for example one thrown in a `void (async () => { ... })()` loop) does not stop vibestd:
  it is logged, and when it came from the plugin's own code or from a call it made through its context it counts in
  `crashed` with `lastError` "unhandled rejection: ...".

### Both forms

- `id` names the plugin in `vibest doctor`, in the routing record of a session it decided, and as the sender of the
  messages it sends. Two plugins with one id: the second is not loaded.
- A plugin imports two packages, exactly so:

  ```ts
  import { Plugin, Session } from "@vibest/plugin"
  import { Effect, Stream } from "effect"
  ```

  `@vibest/plugin` also re-exports the schema namespaces a plugin needs, picked from vibest's schema package:
  `Session` (`Session.Info`, `Session.HarnessInfo`, `Session.SendInput`, `Session.Status`), `PluginContext` (the
  start, agent and tool hook events) and `Generate` (the types of a decision call). A plugin never imports a vibest
  schema from anywhere else.

- `@vibest/plugin` names `effect` as a peer dependency at exactly the version vibestd ships, so installing
  `@vibest/plugin` installs that `effect` with it and gives an author the right types. Do not add a separate `effect`
  version to the plugin's `package.json`: a second copy gives type errors that never mention versions, and the
  package manager refuses or warns at install when the versions differ. At run time vibestd provides its own single
  `effect` (`effect` and `effect/<Module>` for each top-level module) and `@vibest/plugin`; do not bundle them. Any
  other dependency the plugin bundles or installs itself (a folder plugin may have its own `node_modules`). vibest's
  internal modules are not provided and fail to import.
- A module whose default export is anything else, or that names both `effect` and `setup`, is listed as failed with
  `must export default Plugin.define({ id, effect }) or Plugin.define({ id, setup }) from @vibest/plugin`.

### Where the file goes and how it is enabled

- Drop a file (`.ts`, `.js`, `.mts`, `.mjs`) or a folder into `$VIBEST_HOME/plugins/` (`~/.vibest/plugins/` by default).
- Or name it in `plugins` of `$VIBEST_HOME/vibest.json`: a path to a file or a folder, absolute, relative to the file,
  or a `file://` URL; with options, `{ "plugin": "./my-plugin", "options": { … } }`.
- A folder loads the file its `package.json` `exports` names for `./server`, else for `.`, else `server.*` or
  `index.*`.
- `"-<id>"` in `plugins` removes the plugin with that id; `"-*"` removes every plugin listed before it (never vibest's
  built-ins, which are removed only by their exact id).
- Plugins load in order: the plugins folder, then `plugins` in `vibest.json`. Editing a plugin file or
  `vibest.json` reloads it without restarting vibestd. An edit that fails to import keeps the running revision. A
  plugin that fails to import is logged once per revision in vibestd's log, with its name and the error.
- vibestd builds each file of a revision on its own (`Bun.build`, CommonJS) and runs it with its own module wrapper,
  `require`, `require.resolve` and dynamic `import()`, without a module cache, so a reload frees the previous
  revision: editing a plugin does not grow vibestd. Each file sees its own `__dirname` and `import.meta`; a
  dependency resolves as `import` resolves it (an ESM-only package loads), and loads once and stays. A plugin has no
  top-level `await`: its import fails with "await outside an async function", naming the file and line (move the
  await into `effect` or `setup`, or make the function that awaits `async`). The line numbers in a plugin error's
  stack are those of the built file, not of the source. A reload frees what the plugin left behind only once nothing
  holds it: a `setInterval` or `setTimeout` the plugin started keeps its revision alive until the plugin clears it
  (in the Effect form a fiber forked with `Effect.forkScoped` is interrupted for it).
- `vibest doctor` names your active plugins, counts the built-in ones and shows a failed or crashing plugin with its
  error; `vibest api plugin.list` lists every plugin with its status and its counters: `calls`, `changed`, `crashed`,
  `timedOut`, `refused` and `lastError`.

## Context

`Context` is the Effect interface exported by `@vibest/plugin`. The table below lists its members.

`PromiseContext` has the same members, with a Promise for each Effect, an `AsyncIterable` for the `Stream` of
`event.subscribe`, and callbacks that return `Promise<void> | void` and refuse by throwing; its `hook` resolves a
`PromiseRegistration` whose `dispose` is `() => Promise<void>`. A failure in the Effect form (`SessionSendFailed`,
an input that does not decode) is a rejection in the Promise form. The Effect form logs with `Effect.log` and its
levels; the Promise form has `log.debug`, `log.info`, `log.warn` and `log.error` (`(message: string) => void`). Both
reach vibestd's log the same way.

`hook` returns a `Registration`; `dispose` removes the hook early (a second call does nothing). Everything a plugin
registered is removed when it unloads.

| Member                                     | Set          |
| ------------------------------------------ | ------------ |
| `options`                                  | stable       |
| `session.hook("start.before")`             | stable       |
| `session.list`, `session.get`              | stable       |
| `session.send`                             | stable       |
| `session.stop`                             | stable       |
| `event.subscribe`                          | stable       |
| `agent.hook("experimental.choose.before")` | experimental |
| `tool.hook("experimental.execute.before")` | experimental |
| `experimental.session.status`              | experimental |
| `experimental.generate.decisions`          | experimental |

### Hook names

A hook is `<domain>.hook("<action>.<phase>")`:

- the domain is the product noun the hook belongs to: `session`, `agent`, `tool`;
- the action is the verb the CLI and HTTP API use for it: `start`, `choose`, `execute`;
- the phase is `before` (the callback may change the event or refuse) or `after` (it observes);
- an experimental hook's name starts with `experimental.`.

An unknown hook name fails `hook` (a defect in the Effect form, a rejection in the Promise form), naming the hook and
the supported ones, so a plugin that registers it at load fails to load and `vibest doctor` shows why. It never registers a hook that silently never fires.

### How a hook event behaves

- Hooks run in plugin load order, one at a time. Each callback has **5 seconds**.
- A callback gets its own copy of the event as decided so far. It changes the event by assigning to the fields marked
  _write_ below; vibest copies those fields back only when the callback returns in time.
- The event is sealed. Assigning to a field that is not writable, adding a field, or deleting one throws at once
  (a defect in the Effect form):
  `start.before may not write environmentId; it may write prompt, harness, provider, model`. Values under a read-only field
  (arrays, objects) are frozen.
- When the callback returns, every writable field is decoded against its type. A value of the wrong type fails the
  callback with the field named: `start.before wrote a value it may not: Expected string | undefined at ["harness"]`,
  and nothing it wrote is applied.
- A callback that fails or throws (including the two failures above) or times out counts as `crashed` or `timedOut` in
  `vibest doctor` with `lastError`. What that does to the operation is given per hook below. A plugin that fails this
  way never silently stops deciding: the operation it was asked about fails, or for `tool` the failure is logged and
  counted.

## Stable

### `options`

The `options` object of the plugin's entry in `vibest.json` (`{}` when there is none). Editing it reloads the plugin
with the new options. vibest does not validate it.

### `session.hook("start.before")`

Fires before every new agent session starts in this environment (`vibest run`, or the root session's first start),
and decides the harness, provider and model. It does not fire on a resume (`vibest --continue`, `--resume`, the
restart of an existing session) or on `vibest handoff`: those keep the session's stored harness, provider and model,
changed only by the request's own flags. A new session receives the `prompt` decided by the hook, including a new
root started with `vibest -- <prompt>`. On resume, the supplied text is a message to the existing session.

| Field             | Type                                 | Read/write | Meaning                                                                      | Picked from                                      |
| ----------------- | ------------------------------------ | ---------- | ---------------------------------------------------------------------------- | ------------------------------------------------ |
| `prompt`          | `string`                             | write      | the first prompt for a new session                                           | `SessionStart.prompt`                            |
| `files`           | `ReadonlyArray<string>`              | read       | absolute paths of the session copies of `--file` attachments; `[]` if none   | `SessionStart.files`                             |
| `agent`           | `string`                             | read       | the agent id of the session (`--agent` or the one chosen for it)             | `SessionStart.agent`                             |
| `directory`       | `string`                             | read       | the start directory, before a child worktree is created or selected          | `SessionStart.directory`                         |
| `parentSessionId` | `string \| undefined`                | read       | the local parent; `undefined` for roots and remotely dispatched children     | `SessionStart.parentSessionId`                   |
| `harnesses`       | `ReadonlyArray<Session.HarnessInfo>` | read       | every harness vibest knows and whether it can start                          | `SessionStart.harnesses` (`Session.HarnessInfo`) |
| `harness`         | `string \| undefined`                | write      | the harness id to run; `undefined` lets a later plugin or the default decide | `SessionStart.harness`                           |
| `provider`        | `string \| undefined`                | write      | the provider, for a harness that has several                                 | `SessionStart.provider`                          |
| `model`           | `string \| undefined`                | write      | the model id                                                                 | `SessionStart.model`                             |

Harness, provider and model are one group, decided in this order on a new start:

1. `--harness`, `--provider` and `--model` are fixed: a hook's write to them is ignored.
2. Without `--harness`, the other fields start from a candidate: the agent definition's group when it names a harness,
   else the parent session's group (children only). Hooks see this candidate. `--harness` takes no candidate.
3. Hooks run in plugin order; a later hook sees earlier edits. A hook may change any field that is not fixed. A hook
   that changes the harness clears provider and model, and one that changes the provider clears the model, unless it
   sets them itself in the same callback (or they are fixed).
4. With no harness after the hooks, a bare `vibest` root session takes `defaultVibestHarness` from `vibest.json`. Any other
   start (a `vibest run`, local or dispatched from another environment) takes no default; there is no built-in default
   harness, and with none the start fails (`NoHarnessChosen` for a run).

The routing record names who set each field: `flag`, `agent:<id>`, `parent`, `plugin:<id>`, `default` or `stored`.

**Refuse**: fail with `new SessionRefused({ reason })` (the Promise form throws it). The start fails before Vibest creates a terminal or worktree, and the
caller (for example `vibest run`) prints the reason. **Crash or timeout**: the start fails the same way with
`plugin <id> crashed: <error>` or `plugin <id> timed out after 5s`.

`Session.HarnessInfo` exposes `harnessId` and `status`. Check `status.type === "available"` before choosing a harness.

### `session.list` and `session.get`

`list()` answers the live and waiting sessions in this environment: one whose process has not ended, one that has not
started and is not archived, and one waiting to start. A stopped session is omitted unless it is waiting to start, and
an archived session is omitted. `get(sessionId)` answers one session, stopped or archived included, or `undefined`
when the id is unknown.

Each `Session.Info` identifies the session by `environmentId` and `sessionId`. It includes `projectId` and a local
`parentSessionId` (null for roots and remotely dispatched children). Its `state` is `queued`, `running`, `open`,
`stopped` or `archived`, separate from the agent’s observed status. `execution` is the open or latest execution,
if any; its `outcome` is null until it ends. A successful execution ends with `completed`.

`Session.Info` is this list and get shape, not the full `vibest ls` row.

### `session.send`

```ts
// Session.SendInput
{
  readonly text: string
  readonly requestId?: string
}
```

`send(sessionId, { text, requestId? })` queues a message from the plugin to a session, as `vibest send` does. The
recipient's model sees it as a message from vibest naming the plugin (`Message from Vibest · <plugin id>`), and the
inbox row's sender is `{ type: "plugin", plugin: <id> }`. A message to a session that has ended goes to the nearest
running session above it in this environment. `requestId` is an idempotency key the plugin chooses: any non-empty text of
at most 256 characters, the same type as `requestId` of the HTTP `session.send` and of `session.inbox.enqueued`. A
second send with the same `requestId` queues nothing, so a plugin that replays its work after a reload does not send
twice. An input that does not decode is a defect naming the field (a rejection in the Promise form). It fails with
`SessionSendFailed` when the
session does not exist.

`Session.SendInput` is `text` and `requestId`. The plugin is always the sender, and a plugin's message is always queued.

### `session.stop`

```ts
stop(sessionId: string): Effect.Effect<boolean, SessionStopFailed>
```

Stops a running session as `vibest stop` does, recorded as stopped by the plugin: its harness ends and its terminal
closes; its worktree and messages stay, and the next message resumes it. It answers whether this call stopped it.
It can stop a root session. A session that is not running answers `false`. An archived session fails with
`SessionStopFailed`.

### `event.subscribe`

A `Stream` (an `AsyncIterable` in the Promise form) of the facts vibest records in this environment, each after it is committed, in commit order. A
nonempty tuple of `types` narrows the events. An omitted filter, an empty list, or any array that is not a nonempty tuple does not: the type is
every public event, and that is also what the host emits for an omitted or empty filter. A dynamic list still filters at runtime when it is not
empty, so the consumer checks `event.type`. It is live: no replay of earlier facts, no cursor. An unknown type is logged and
ignored. It ends when the plugin unloads; ending the stream (or leaving the `for await` loop) ends it early.

Use `EventType` for the union of public event names and `EventOf<T>` for the event with name `T`.
For example, `EventOf<"session.inbox.enqueued">["data"]` includes `sourceEnvironmentId`, the environment the
message came from. The HTTP stream (`GET /api/event`) also carries these facts, plus live updates that plugins
do not receive.

`routing` is not on `session.created` or `session.handoff.done`, and `target` is not on `environment.added`. A plugin-only caller has no replacement: `event.subscribe` is not sent `session.updated` or `environment.updated`, the plugin API has no `environment.list`, and `session.list` / `session.get` omit `routing`. An HTTP client can read the current row where the field is still present (`routing` on `session.updated`, `target` on `environment.updated` or `environment.list`). That row is not the historical fact. The stored events are unchanged. Another environment has to run this generation too: `event.subscribe` is forwarded, and a different generation does not connect.

## Experimental

Experimental members may change or go in any release without notice or alias. A hook's name says so; other members
live under `context.experimental`.

### `agent.hook("experimental.choose.before")`

Fires in this environment, before `start.before`, when a start here names no agent. That includes a session this environment
forwards to another environment: the agent is chosen here and sent with the call, and the other environment does not ask again.
A caller that names an agent is final and this hook is not asked.

| Field             | Type                  | Read/write | Meaning                                                             | Picked from                   |
| ----------------- | --------------------- | ---------- | ------------------------------------------------------------------- | ----------------------------- |
| `directory`       | `string`              | read       | the start directory, before a child worktree is created or selected | `AgentChoice.directory`       |
| `parentSessionId` | `string \| undefined` | read       | the parent in the environment choosing the agent, if any            | `AgentChoice.parentSessionId` |
| `prompt`          | `string`              | read       | its task                                                            | `AgentChoice.prompt`          |
| `agent`           | `string \| undefined` | write      | the agent id to use                                                 | `AgentChoice.agent`           |

For a root session `agent` starts as `defaultVibestAgent` from `vibest.json` (unset when there is none); for any other start (a
`vibest run`, local or dispatched from another environment) it starts unset. The built-in `vibest.agent` hook runs before a user hook and fills in an unset `agent`: `coordinator` for a session a person opens, `general` for any other start. A user hook sees that
choice. Leave `agent` unchanged to keep it, or set it to replace it. Clear it and the start is refused (`no plugin chose
an agent; name one with --agent`). The choice is not listed in the
session's routing changes. **Refuse** with `SessionRefused`; a crash or timeout fails the start like `start.before`.

Experimental because one decider per session and its place before `start.before` may change.

### `tool.hook("experimental.execute.before")`

Fires before an agent's harness runs a tool call, through the harness's pre-tool hook. The event is read only. It does
not see the `tools.vibest` calls a script makes inside CodeMode (`vibest mcp exec`), which are not harness tool calls.

| Field               | Type         | Read/write | Meaning                                             | Picked from             |
| ------------------- | ------------ | ---------- | --------------------------------------------------- | ----------------------- |
| `tool`              | `string`     | read       | the harness's tool name (`Bash`, `bash`, `Edit`, …) | `ToolExecution.tool`    |
| `input`             | `JsonObject` | read       | the tool call's input as the harness sends it       | `ToolExecution.input`   |
| `cwd`               | `string`     | read       | the directory the call runs in                      | `ToolExecution.cwd`     |
| `session.sessionId` | `string`     | read       | the calling session                                 | `ToolExecution.session` |
| `session.agent`     | `string`     | read       | its agent                                           | `ToolExecution.session` |
| `session.directory` | `string`     | read       | its directory                                       | `ToolExecution.session` |

**Refuse**: fail with `new ToolRefused({ reason })` (the Promise form throws it); the harness refuses the call and the agent sees the reason. A
callback that crashes or times out is logged, counted, and skipped, so one broken plugin does not stop every tool call.
While plugins are still loading, a tool call is refused, naming them.

Experimental because tool names and inputs differ per harness and are passed through as each harness sends them.

### `experimental.session.status`

`status(sessionId)` returns `Session.Status` or `undefined`. The `status` field is the observed agent status:
`idle`, `working`, `blocked`, `done`, `error` or `unknown`. The result also includes the session and environment
IDs and the latest Git observation. Terminal observations can change, so this method is experimental.

### `experimental.generate.decisions`

`decisions(request)` asks a decision model typed questions about some input and returns one answer per question, in
order, with its probabilities. The request (`Generate.DecisionRequest`), the answer (`Generate.DecisionResult`) and the
failures (`Generate.DecisionError`: `InvalidRequest`, `ModelNotFound`, `ModelUnsupported`, `ProviderRequestFailed`,
`ServiceUnavailable`) are those of the HTTP operation of the same name. vibestd sends it with the key saved by
`vibest auth login <provider>`, which the plugin never sees.

```ts
import { Plugin } from "@vibest/plugin"
import { Effect } from "effect"

export default Plugin.define({
  id: "review-router",
  effect: ({ session, experimental }) =>
    session
      .hook("start.before", (event) =>
        experimental.generate
          .decisions({
            model: { providerID: "typesafe", id: "jev-1.14.0" },
            input: [{ type: "text", text: event.prompt }],
            questions: [{ type: "predicate", name: "review", instructions: "The task is a code review." }],
          })
          .pipe(
            Effect.timeout("4 seconds"),
            Effect.map(({ answers: [answer] }) => {
              if (answer?.type === "predicate" && answer.probability > 0.8) event.harness = "pi"
            }),
            Effect.catch((error) => Effect.logWarning(error.message)),
          ),
      )
      .pipe(Effect.asVoid),
})
```

The call has no short time limit of its own: a request that never reached the provider, or that it refused as rate
limited or overloaded, is sent up to three times more, after some seconds or as long as the provider asks. In a hook,
set a limit as above; interrupting the Effect ends the request. The Promise form cannot end a request early. A model
that `providers` in `vibest.json` describes in full (its `package` and `type: "decision"`) is asked without the
models.dev catalog, which vibestd otherwise fetches again first when its copy is older than five minutes.

Experimental because the request and the answer are OpenCode's and change with it.

## Errors

```ts
import { SessionRefused, ToolRefused } from "@vibest/plugin"
import { Effect } from "effect"

Effect.fail(new SessionRefused({ reason: "no runs in the release branch" }))
throw new ToolRefused({ reason: "writes outside the project are not allowed" })
```

## What is promised

- **Stable** members are the ones vibest means to keep. While no vibest API is declared stable they may still change
  in a release, with a migration note under "Breaking changes" in the changelog. Once the plugin API is declared
  stable, a stable member changes only by adding; a renamed or moved one keeps its old name as a deprecated alias until
  the next minor release.
- **Experimental** members (an `experimental.` hook name, or `context.experimental`) may change or go in any release,
  without notice or alias. One graduates by losing the prefix.
- There is no plugin API version number. `@vibest/plugin` is released with vibest, at the same version. A plugin that
  writes a field that no longer exists, or a value of the wrong type, fails loudly as described above; a read of a field
  that no longer exists is not caught.
- The fields on this page are `@vibest/schema`'s `Session`, `PluginContext` and `Generate` (`Session.Info`, `Session.HarnessInfo`,
  `Session.SendInput`, `Session.Status`, and `PluginContext.SessionStart`, `AgentChoice` and `ToolExecution`) plus the public event types. Each is a projection of the canonical schema, and the plugin API uses that same value.

## Examples

### A router

Pick Pi for questions and keep Claude for the rest, only when the harness can start:

```ts
import { Plugin } from "@vibest/plugin"
import { Effect } from "effect"

export default Plugin.define({
  id: "router",
  effect: ({ session }) =>
    session
      .hook("start.before", (event) =>
        Effect.sync(() => {
          const ready = (id: string) => event.harnesses.some((h) => h.harnessId === id && h.status.type === "available")

          if (event.harness !== undefined || event.provider !== undefined || event.model !== undefined) return
          if (event.prompt.startsWith("ask:") && ready("pi")) event.harness = "pi"
          else if (ready("claude")) event.harness = "claude"
        }),
      )
      .pipe(Effect.asVoid),
})
```

### A policy that refuses

Refuse starts from directories whose paths begin with a configured prefix:

```ts
import { Plugin, SessionRefused } from "@vibest/plugin"
import { Effect } from "effect"

export default Plugin.define({
  id: "protected-dirs",
  effect: ({ options, session }) => {
    const protectedDirs = Array.isArray(options.dirs) ? options.dirs.filter((d) => typeof d === "string") : []

    return session
      .hook("start.before", (event) =>
        protectedDirs.some((dir) => event.directory.startsWith(dir))
          ? Effect.fail(new SessionRefused({ reason: `${event.directory} is protected` }))
          : Effect.void,
      )
      .pipe(Effect.asVoid)
  },
})
```

`vibest.json`: `{ "plugins": [{ "plugin": "./protected-dirs.ts", "options": { "dirs": ["/srv/release"] } }] }`

### A notifier

Notify the local parent once per failed execution, if there is one:

```ts
import { Plugin } from "@vibest/plugin"
import { Effect, Stream } from "effect"

export default Plugin.define({
  id: "failure-notifier",
  effect: ({ session, event }) =>
    event.subscribe({ types: ["session.execution.failed"] }).pipe(
      Stream.runForEach((fact) =>
        Effect.gen(function* () {
          const failed = yield* session.get(fact.data.sessionId)

          if (failed?.parentSessionId == null) return
          yield* session
            .send(failed.parentSessionId, {
              text: `${failed.title} (${failed.sessionId}) failed: ${fact.data.failure.message}`,
              requestId: `failed:${failed.sessionId}:${fact.data.executionId}`,
            })
            .pipe(Effect.catch((error) => Effect.logWarning(error.message)))
        }),
      ),
      Effect.forkScoped,
      Effect.asVoid,
    ),
})
```

The Promise form also skips sessions without a local parent:

```ts
import { Plugin } from "@vibest/plugin"

export default Plugin.define({
  id: "failure-notifier",
  setup: ({ log, session, event }) => {
    void (async () => {
      for await (const fact of event.subscribe({ types: ["session.execution.failed"] })) {
        const failed = await session.get(fact.data.sessionId)

        if (failed?.parentSessionId == null) continue
        try {
          await session.send(failed.parentSessionId, {
            text: `${failed.title} (${failed.sessionId}) failed: ${fact.data.failure.message}`,
            requestId: `failed:${failed.sessionId}:${fact.data.executionId}`,
          })
        } catch (error) {
          log.error(error instanceof Error ? error.message : String(error))
        }
      }
    })()
  },
})
```
