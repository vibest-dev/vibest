# vibest plugin API

This is the reference for `@vibest/plugin`, the API a plugin you write uses. Every field a plugin can see is on this
page. vibest's own integrations (harnesses, runtimes, machine links) use a separate built-in context that is not
published and not described here.

**Status.** No vibest API is declared stable yet (see "What is promised" below). Members marked _stable_ are the ones
vibest means to keep; members under `experimental` may change or go in any release without notice.

## A plugin

A plugin is a module whose default export is `Plugin.define({ id, setup })`:

```ts
import { Plugin } from "@vibest/plugin"

export default Plugin.define({
  id: "my-plugin",
  setup: async (context) => {
    await context.session.hook("start.before", (event) => {
      if (event.prompt.startsWith("ask:")) event.harness = "pi"
    })

    return () => console.log("unloaded")
  },
})
```

```ts
interface Plugin {
  readonly id: string
  readonly setup: (context: Context) => Promise<Cleanup | void> | Cleanup | void
}

type Cleanup = () => Promise<void> | void
```

- `id` names the plugin in `vibest doctor`, in the routing record of a session it decided, and as the sender of the
  messages it sends. Two plugins with one id: the second is not loaded.
- `setup` runs once per load and has 5 seconds. What it registers lasts until the plugin is unloaded or reloaded. The
  `Cleanup` it may return runs when the plugin unloads.
- vibestd provides `@vibest/plugin` to the plugin when it loads it: import it normally and do not bundle it. Nothing
  else is provided; a plugin bundles or installs its own dependencies (a folder plugin may have its own
  `node_modules`).
- Only this form loads. A module whose default export is anything else is listed as failed with
  `must export default Plugin.define({ id, setup }) from @vibest/plugin`.

### Where the file goes and how it is enabled

- Drop a file (`.ts`, `.js`, `.mts`, `.mjs`) or a folder into `$VIBEST_HOME/plugins/` (`~/.vibest/plugins/` by default).
- Or name it in `plugins` of `$VIBEST_HOME/vibest.json`: a path to a file or a folder, absolute, relative to the file,
  or a `file://` URL; with options, `{ "package": "./my-plugin", "options": { … } }`.
- A folder loads the file its `package.json` `exports` names for `./server`, else for `.`, else `server.*` or
  `index.*`.
- `"-<id>"` in `plugins` removes the plugin with that id; `"-*"` removes every plugin listed before it (never vibest's
  built-ins, which are removed only by their exact id).
- Plugins load in order: the plugins folder, then `plugins` in `vibest.json`. Editing a plugin file or
  `vibest.json` reloads it without restarting vibestd. An edit that fails to import keeps the running revision.
- `vibest doctor` lists every plugin with its status (`active` or `failed` with the error) and its counters:
  `calls`, `changed`, `crashed`, `timedOut`, `refused` and `lastError`.

> Unsure: the config entry key `package` may be renamed to `plugin` by audit package 5 (I-235), since an entry is a
> path, not an npm package.

## Context

```ts
interface Context {
  readonly options: PluginOptions
  readonly session: {
    readonly hook: <Name extends keyof SessionHooks>(
      name: Name,
      callback: (event: SessionHooks[Name]) => Promise<void> | void,
    ) => Promise<Registration>
    readonly list: () => Promise<ReadonlyArray<SessionInfo>>
    readonly get: (sessionId: string) => Promise<SessionInfo | undefined>
    readonly send: (sessionId: string, input: SendInput) => Promise<void>
  }
  readonly event: {
    readonly subscribe: <T extends EventType = EventType>(input?: {
      readonly types?: ReadonlyArray<T>
    }) => AsyncIterable<EventOf<T>>
  }
  readonly agent: {
    readonly hook: <Name extends keyof AgentHooks>(
      name: Name,
      callback: (event: AgentHooks[Name]) => Promise<void> | void,
    ) => Promise<Registration>
  }
  readonly tool: {
    readonly hook: <Name extends keyof ToolHooks>(
      name: Name,
      callback: (event: ToolHooks[Name]) => Promise<void> | void,
    ) => Promise<Registration>
  }
  readonly experimental: {
    readonly session: {
      readonly status: (sessionId: string) => Promise<SessionStatus | undefined>
      readonly stop: (sessionId: string, options?: { readonly idleSinceAt?: number }) => Promise<boolean>
    }
  }
}

interface Registration {
  readonly dispose: () => Promise<void>
}

type PluginOptions = JsonObject
```

`hook` returns a `Registration`; `dispose` removes the hook early (a second call does nothing). Everything a plugin
registered is removed when it unloads.

| Member                                     | Set          |
| ------------------------------------------ | ------------ |
| `options`                                  | stable       |
| `session.hook("start.before")`             | stable       |
| `session.list`, `session.get`              | stable       |
| `session.send`                             | stable       |
| `event.subscribe`                          | stable       |
| `agent.hook("experimental.choose.before")` | experimental |
| `tool.hook("experimental.execute.before")` | experimental |
| `experimental.session.status`              | experimental |
| `experimental.session.stop`                | experimental |

### Hook names

A hook is `<domain>.hook("<action>.<phase>")`:

- the domain is the product noun the hook belongs to: `session`, `agent`, `tool`;
- the action is the verb the CLI and HTTP API use for it: `start`, `choose`, `execute`;
- the phase is `before` (the callback may change the event or refuse) or `after` (it observes);
- an experimental hook's name starts with `experimental.`.

An unknown hook name throws when `hook` is called, naming the hook and the supported ones, so a plugin that awaits it
in `setup` fails to load and `vibest doctor` shows why. It never registers a hook that silently never fires.

### How a hook event behaves

- Hooks run in plugin load order, one at a time. Each callback has **5 seconds**.
- A callback gets its own copy of the event as decided so far. It changes the event by assigning to the fields marked
  _write_ below; vibest copies those fields back only when the callback returns in time.
- The event is sealed. Assigning to a field that is not writable, adding a field, or deleting one throws at once:
  `start.before may not write machine; it may write prompt, harness, provider, model`. Values under a read-only field
  (arrays, objects) are frozen.
- When the callback returns, every writable field is decoded against its type. A value of the wrong type fails the
  callback with the field named: `start.before wrote a value it may not: Expected string | undefined at ["harness"]`,
  and nothing it wrote is applied.
- A callback that throws (including the two failures above) or times out counts as `crashed` or `timedOut` in
  `vibest doctor` with `lastError`. What that does to the operation is given per hook below. A plugin that fails this
  way never silently stops deciding: the operation it was asked about fails, or for `tool` the failure is logged and
  counted.

## Stable

### `options`

The `options` object of the plugin's entry in `vibest.json` (`{}` when there is none). Editing it reloads the plugin
with the new options. vibest does not validate it.

### `session.hook("start.before")`

Fires before every agent session starts on this machine, the entry session included, and again when `vibest handoff`
moves a session to another harness. It decides the harness, provider and model, and may change the prompt.

| Field             | Type                          | Read/write | Meaning                                                                      | Picked from                                      |
| ----------------- | ----------------------------- | ---------- | ---------------------------------------------------------------------------- | ------------------------------------------------ |
| `prompt`          | `string`                      | write      | the task the agent receives                                                  | `SessionStart.prompt`                            |
| `agent`           | `string`                      | read       | the agent id of the session (`--agent` or the one chosen for it)             | `SessionStart.agent`                             |
| `directory`       | `string`                      | read       | the directory the session will run in                                        | `SessionStart.directory`                         |
| `parentSessionId` | `string \| undefined`         | read       | the session that started this one; `undefined` for a root session            | `SessionStart.parentSessionId`                   |
| `harnesses`       | `ReadonlyArray<HarnessEntry>` | read       | every harness vibest knows and whether it can start                          | `SessionStart.harnesses` (`Session.HarnessInfo`) |
| `harness`         | `string \| undefined`         | write      | the harness id to run; `undefined` lets a later plugin or the default decide | `SessionStart.harness`                           |
| `provider`        | `string \| undefined`         | write      | the provider, for a harness that has several                                 | `SessionStart.provider`                          |
| `model`           | `string \| undefined`         | write      | the model id                                                                 | `SessionStart.model`                             |

The values start as the caller and the agent definition set them (`--harness`, `--provider`, `--model`, the agent's
own choice, or what a handoff inherits). A later plugin sees and may overwrite an earlier one's choice; the session's
routing record names which plugin decided each field.

**Refuse**: throw `new SessionRefused({ reason })`. The start fails before any terminal or worktree exists, and the
caller (for example `vibest run`) prints the reason. **Crash or timeout**: the start fails the same way with
`plugin <id> crashed: <error>` or `plugin <id> timed out after 5s`.

```ts
type HarnessEntry = {
  readonly harnessId: string
  readonly status:
    | { readonly type: "available" }
    | { readonly type: "missing"; readonly message: string }
    | { readonly type: "outdated"; readonly message: string; readonly update?: ReadonlyArray<string> }
    | { readonly type: "setup"; readonly message: string }
    | { readonly type: "plugin"; readonly message: string }
}
```

Picked from `Session.HarnessInfo` (`harnessId`, `status`; `binary`, `version`, `minVersion` and `listing` are left
out). A harness can start only when its `status.type` is `"available"`.

### `session.list` and `session.get`

`list()` answers the sessions `vibest ls` lists on this machine (every one not archived); `get(sessionId)` one session,
or `undefined` when there is none.

```ts
type SessionInfo = {
  readonly sessionId: string
  readonly projectId: string
  readonly parentSessionId: string | null
  readonly title: string
  readonly agent: string
  readonly harness: string
  readonly provider: string | null
  readonly model: string | null
  readonly directory: string
  readonly state: "waiting" | "running" | "idle" | "stopped" | "archived"
  readonly execution: {
    readonly executionId: number
    readonly outcome: "succeeded" | "failed" | "interrupted" | "lost" | "not_started" | null
    readonly summary: string
    readonly endedAt: number | null
  } | null
  readonly createdAt: number
  readonly activeAt: number
}
```

| Field                                   | Meaning                                                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sessionId`, `projectId`                | the session and its project                                                                                                                      |
| `parentSessionId`                       | the session that started it; `null` for a root session                                                                                           |
| `title`                                 | its title                                                                                                                                        |
| `agent`, `harness`, `provider`, `model` | what it runs                                                                                                                                     |
| `directory`                             | where it runs                                                                                                                                    |
| `state`                                 | `waiting` to start, `running` an execution, `idle` between executions, `stopped` (its process ended, it resumes on the next message), `archived` |
| `execution`                             | its open or latest execution: `outcome` is `null` while it runs; `summary` is the start of its reply; `endedAt` in ms                            |
| `createdAt`, `activeAt`                 | when it was created and when it last did anything, in ms since the epoch                                                                         |

Picked from `Session.Info` (the shape `vibest ls` prints). Left out: `runtime`, `terminal`, `machine`, `routing`,
`to`, `task`.

### `session.send`

```ts
type SendInput = {
  readonly text: string
  readonly requestId?: string
}
```

`send(sessionId, { text, requestId? })` queues a message from the plugin to a session, as `vibest send` does. The
recipient's model sees it as a message from vibest naming the plugin (`Message from Vibest · <plugin id>`), and the
inbox row's sender is `{ type: "plugin", plugin: <id> }`. A message to a session that has ended goes to the nearest
running session above it on this machine. A second send with the same `requestId` queues nothing, so a plugin that
replays its work after a reload does not send twice. It rejects with an error tagged `SessionSendFailed` when the
session does not exist.

Picked from `Session.SendInput` (`text`, `requestId`; the HTTP API's `actor` and `delivery` are left out: the
plugin is always the sender, and a plugin's message is always queued).

### `event.subscribe`

```ts
subscribe<T extends EventType = EventType>(input?: { readonly types?: ReadonlyArray<T> }): AsyncIterable<EventOf<T>>
```

An `AsyncIterable` of the facts vibest records on this machine, each after it is committed, in commit order: all of
them, or only the `types` asked for. It is live: no replay of earlier facts, no cursor. An unknown type is logged and
ignored. The iterable ends when the plugin unloads; leaving the `for await` loop ends it early. These are the same
facts and the same payloads as the HTTP event stream.

Every fact has this envelope:

```ts
type Event<T extends EventType> = {
  readonly id: string
  readonly type: T
  readonly created: number
  readonly durable: { readonly aggregateId: string; readonly seq: number; readonly version: number }
  readonly data: /* the payload below */
}
```

Shared payload parts:

```ts
type Actor =
  | {
      readonly type: "session"
      readonly sessionId: string
      readonly agent?: string
      readonly title?: string
      readonly machine?: string
    }
  | { readonly type: "plugin"; readonly plugin: string }
  | { readonly type: "vibest" }
  | {
      readonly type: "user"
      readonly harness?: string
      readonly harnessSessionId?: string
      readonly app?: string
      readonly appSessionId?: string
    }

type Repository = { readonly path: string; readonly url?: string }

type Failure = { readonly message: string; readonly kind?: "limit"; readonly resetAt?: number }

type Routing = {
  readonly decisions: JsonObject
  readonly trace: ReadonlyArray<{
    readonly plugin: string
    readonly hook: string
    readonly outcome: "ok" | "refused" | "crashed" | "timeout"
    readonly durationMs: number
    readonly changes: ReadonlyArray<{
      readonly field: string
      readonly from?: Json
      readonly to?: Json
      readonly overwrote?: string
    }>
    readonly reason?: string
    readonly error?: string
  }>
}
```

| Type                                             | Payload (`data`)                                                                                                                                                                                             | When                                          |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `project.created`                                | `projectId`, `directory?`, `repositories: Repository[]`                                                                                                                                                      | a project is registered                       |
| `project.moved`                                  | `projectId`, `from`, `to`, `repositories`                                                                                                                                                                    | its folder moved                              |
| `project.repositories.changed`                   | `projectId`, `repositories`                                                                                                                                                                                  | its repositories changed                      |
| `project.archived` / `project.unarchived`        | `projectId`                                                                                                                                                                                                  |                                               |
| `session.created`                                | `sessionId`, `projectId`, `agent`, `title`, `directory`, `parentSessionId?`, `origin?: { machineId, projectId, sessionId? }`, `messageId?`, `harness`, `provider?`, `model?`, `runtime`, `routing?: Routing` | a session is created                          |
| `session.handoff.done`                           | `sessionId`, `harness`, `provider?`, `model?`, `runtime`, `routing?`, `processId?`, `actor: Actor`                                                                                                           | a session moved to another harness            |
| `session.renamed`                                | `sessionId`, `title`                                                                                                                                                                                         |                                               |
| `session.directory.changed`                      | `sessionId`, `directory`                                                                                                                                                                                     |                                               |
| `session.archived`                               | `sessionId`, `actor?`                                                                                                                                                                                        |                                               |
| `session.linked` / `session.unlinked`            | `sessionId`, `toSessionId`, `toMachineId?`, `actor?`                                                                                                                                                         | a link between sessions is added or removed   |
| `session.execution.allocated`                    | `sessionId`, `executionId`, `processId?`, `typed?`                                                                                                                                                           | an execution is about to be typed             |
| `session.execution.started`                      | `sessionId`, `executionId`, `processId?`                                                                                                                                                                     | the agent began working                       |
| `session.execution.succeeded`                    | `sessionId`, `executionId`, `reply?`                                                                                                                                                                         | it finished with a reply                      |
| `session.execution.failed`                       | `sessionId`, `executionId`, `failure: Failure`, `reply?`                                                                                                                                                     | it failed (`kind: "limit"` for a usage limit) |
| `session.execution.interrupted`                  | `sessionId`, `executionId`, `reason?`, `reply?`, `actor?`                                                                                                                                                    | it was interrupted                            |
| `session.execution.unresolved`                   | `sessionId`, `executionId`, `observation: "lost" \| "not_started"`, `failure?`, `reply?`                                                                                                                     | vibest could not tell how it ended            |
| `session.execution.input.typed`                  | `sessionId`, `executionId`, `typed`                                                                                                                                                                          | text was typed into it                        |
| `session.inbox.enqueued`                         | `sessionId`, `messageId`, `sender: Actor`, `senderExecutionId?`, `requestId?`, `transferId?`, `aboutSessionId?`, `text`, `delivery: "steer" \| "queue"`                                                      | a message was queued for the session          |
| `session.inbox.delivered`                        | `sessionId`, `messageId`, `recipientExecutionId`                                                                                                                                                             | it reached the agent                          |
| `session.inbox.failed` / `session.inbox.dropped` | `sessionId`, `messageId`, `reason`                                                                                                                                                                           | it could not be delivered / was dropped       |
| `machine.added`                                  | `name`, `machineId`, `target: { type: "ssh"; destination: string }`                                                                                                                                          | another machine was added                     |
| `machine.removed`                                | `name`                                                                                                                                                                                                       | it was removed                                |

Optional fields (`?`) are left out when not set. Times are ms since the epoch; ids of executions and messages are
integers.

> Unsure: several payload fields describe how vibest works inside rather than product facts: `processId`,
> `session.execution.allocated` and its `typed`, `session.execution.input.typed`, `transferId`, `origin`, `runtime` and
> `routing`. They are public today because the HTTP event stream carries them; the event set is one contract for both.
> If they should not be promised, they should leave the public event set (`PublicEvents`) for HTTP and plugins alike.

## Experimental

Experimental members may change or go in any release without notice or alias. A hook's name says so; other members
live under `context.experimental`.

### `agent.hook("experimental.choose.before")`

Fires once for a new session whose caller named no agent, on the machine that starts it, before `start.before`. The
agent a caller names is final and this hook is not asked.

| Field             | Type                  | Read/write | Meaning                               | Picked from                   |
| ----------------- | --------------------- | ---------- | ------------------------------------- | ----------------------------- |
| `directory`       | `string`              | read       | the directory the session will run in | `AgentChoice.directory`       |
| `parentSessionId` | `string \| undefined` | read       | the session that starts it            | `AgentChoice.parentSessionId` |
| `prompt`          | `string`              | read       | its task                              | `AgentChoice.prompt`          |
| `agent`           | `string \| undefined` | write      | the agent id to use                   | `AgentChoice.agent`           |

When no callback leaves an `agent`, vibest's built-in choice applies (the coordinator for a root session, `general`
for a subagent). **Refuse** with `SessionRefused`; a crash or timeout fails the start like `start.before`.

Experimental because one decider per session and its place before `start.before` may change.

### `tool.hook("experimental.execute.before")`

Fires before an agent's harness runs a tool call, through the harness's pre-tool hook. The event is read only.

| Field               | Type         | Read/write | Meaning                                             | Picked from             |
| ------------------- | ------------ | ---------- | --------------------------------------------------- | ----------------------- |
| `tool`              | `string`     | read       | the harness's tool name (`Bash`, `bash`, `Edit`, …) | `ToolExecution.tool`    |
| `input`             | `JsonObject` | read       | the tool call's input as the harness sends it       | `ToolExecution.input`   |
| `cwd`               | `string`     | read       | the directory the call runs in                      | `ToolExecution.cwd`     |
| `session.sessionId` | `string`     | read       | the calling session                                 | `ToolExecution.session` |
| `session.agent`     | `string`     | read       | its agent                                           | `ToolExecution.session` |
| `session.directory` | `string`     | read       | its directory                                       | `ToolExecution.session` |

**Refuse**: throw `new ToolRefused({ reason })`; the harness refuses the call and the agent sees the reason. A
callback that crashes or times out is logged, counted, and skipped, so one broken plugin does not stop every tool call.
While plugins are still loading, a tool call is refused, naming them.

Experimental because tool names and inputs differ per harness and are passed through as each harness sends them.

### `experimental.session.status`

`status(sessionId)` answers what the session's agent is observed doing, read from its terminal and worktree, or
`undefined`:

```ts
type SessionStatus = {
  readonly sessionId: string
  readonly machine?: string | null
  readonly status: "idle" | "working" | "blocked" | "done" | "unknown"
  readonly finishedTurns: number | null
  readonly git:
    | {
        readonly type: "known"
        readonly branch: string
        readonly pushed: boolean
        readonly saved: boolean
        readonly why: string
      }
    | { readonly type: "unknown"; readonly error: string }
    | null
}
```

`Session.Status` as `vibest read` prints it. Experimental because it is an observation of the terminal, which may move.

### `experimental.session.stop`

`stop(sessionId, { idleSinceAt? })` stops a running session as `vibest stop` does, recorded as stopped by the plugin:
its harness ends and its terminal closes; its worktree and messages stay, and the next message resumes it. With
`idleSinceAt` (ms) it stops only a session that did nothing after that time and has nothing waiting. It answers
whether this call stopped it. A root or archived session rejects with an error tagged `SessionStopFailed`.

Experimental because `idleSinceAt` is shaped for one use (stopping idle subagents).

## Errors

```ts
import { SessionRefused, ToolRefused } from "@vibest/plugin"

throw new SessionRefused({ reason: "no runs in the release branch" })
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
- The fields on this page are picked from vibest's schema package (`Session.Info`, `Session.HarnessInfo`,
  `Session.SendInput`, `Session.Status`, the start, agent and tool hook events, and the public event set). The HTTP API,
  the CLI output and the plugin API take each shape from that one definition.

## Examples

### A router

Pick Pi for questions and keep Claude for the rest, only when the harness can start:

```ts
import { Plugin } from "@vibest/plugin"

export default Plugin.define({
  id: "router",
  setup: async ({ session }) => {
    await session.hook("start.before", (event) => {
      const ready = (id: string) => event.harnesses.some((h) => h.harnessId === id && h.status.type === "available")

      if (event.harness !== undefined) return
      event.harness = event.prompt.startsWith("ask:") && ready("pi") ? "pi" : "claude"
    })
  },
})
```

### A policy that refuses

Refuse agent runs in a protected checkout, named in the plugin's options:

```ts
import { Plugin, SessionRefused } from "@vibest/plugin"

export default Plugin.define({
  id: "protected-dirs",
  setup: async ({ options, session }) => {
    const protectedDirs = Array.isArray(options.dirs) ? options.dirs.filter((d) => typeof d === "string") : []

    await session.hook("start.before", (event) => {
      if (protectedDirs.some((dir) => event.directory.startsWith(dir)))
        throw new SessionRefused({ reason: `${event.directory} is protected; run in a worktree` })
    })
  },
})
```

`vibest.json`: `{ "plugins": [{ "package": "./protected-dirs.ts", "options": { "dirs": ["/srv/release"] } }] }`

### A notifier

Tell a session's parent when one of its subagents fails, once per execution:

```ts
import { Plugin } from "@vibest/plugin"

export default Plugin.define({
  id: "failure-notifier",
  setup: ({ session, event }) => {
    void (async () => {
      for await (const fact of event.subscribe({ types: ["session.execution.failed"] })) {
        const failed = await session.get(fact.data.sessionId)

        if (failed?.parentSessionId == null) continue
        await session.send(failed.parentSessionId, {
          text: `${failed.title} (${failed.sessionId}) failed: ${fact.data.failure.message}`,
          requestId: `failed:${failed.sessionId}:${fact.data.executionId}`,
        })
      }
    })()
  },
})
```
