import { Runtime } from "@vibest/plugin/builtin"
import { PROCESS_ID_ENV, SESSION_ID_ENV } from "@vibest/schema/caller-env"
import { Layout } from "@vibest/schema/layout"
import { ProcessEvent } from "@vibest/schema/process-event"
import { Session } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, Exit, Fiber, Layer, Path, Queue, Schema, Scope, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { Bus } from "../bus.ts"
import { BOT_RUNTIME, executionStateOf, isBot } from "../database/rows.ts"
import { Dispatch } from "../dispatch/dispatch.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Harness } from "../harness.ts"
import * as Reactor from "../reactor.ts"
import { Runtimes } from "../runtime/registry.ts"
import { FILES } from "../session/attachments.ts"
import { SessionStore } from "../session/store.ts"
import { argsOf, BotClaude, ENV, PROGRAM } from "./claude.ts"

export * as BotRuntime from "./runtime.ts"

const KEPT_LINES = 200

const Terminal = Schema.Struct({ pid: Schema.String })

type Terminal = typeof Terminal.Type

interface Child {
  readonly scope: Scope.Closeable
  readonly errors: Array<string>
  ended: boolean
}

export const make = Effect.gen(function* () {
  const scope = yield* Effect.scope
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const harness = yield* Harness.Service
  const claude = yield* BotClaude.Service
  const layout = yield* Layout
  const path = yield* Path.Path
  const { events, publish } = yield* Runtime.makeEvents<Terminal>({ status: "online" })
  const children = new Map<string, Child>()

  const childOf = ({ pid }: Terminal) =>
    Effect.suspend(() => {
      const child = children.get(pid)

      return child === undefined
        ? Effect.fail(new Runtime.RuntimeError({ code: "not_found", message: `no process ${pid}` }))
        : Effect.succeed(child)
    })

  const end = Effect.fnUntraced(function* (terminal: Terminal, child: Child) {
    if (child.ended) return
    child.ended = true
    yield* Scope.close(child.scope, Exit.void)
    yield* publish({ type: "exited", terminal })
  })

  const start = Effect.fnUntraced(function* (
    { projectId, cwd, launch }: Runtime.OpenInput<Terminal>,
    childScope: Scope.Closeable,
  ) {
    const [command = "", ...args] = launch.argv
    const id = Session.Id.make(launch.env[SESSION_ID_ENV]!)
    const lines = yield* Queue.unbounded<string>()

    const program = yield* spawner.spawn(
      ChildProcess.make(command, argsOf(args, path.join(layout.sessionFolder(projectId!, id), FILES)), {
        cwd,
        env: { ...launch.env, ...ENV, PATH: yield* harness.path },
        extendEnv: true,
        detached: true,
        stdin: Stream.encodeText(Stream.fromQueue(lines)),
        stdout: "pipe",
        stderr: "pipe",
        forceKillAfter: "5 seconds",
      }),
    )

    const terminal = { pid: String(program.pid) }
    const child: Child = { scope: childScope, errors: [], ended: false }
    children.set(terminal.pid, child)

    const hear = yield* claude.converse({
      id,
      process: Number(launch.env[PROCESS_ID_ENV]),
      pid: Number(program.pid),
      first: launch.prompt,
      write: (line) => Queue.offer(lines, `${line}\n`),
    })

    yield* program.stderr.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) =>
        Effect.sync(() => {
          if (child.errors.push(line) > KEPT_LINES) child.errors.shift()
        }),
      ),
      Effect.ignore,
      Effect.forkScoped,
    )

    const reading = yield* program.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach(hear),
      Effect.ignore,
      Effect.forkScoped,
    )

    yield* program.exitCode.pipe(
      Effect.ignore,
      Effect.andThen(Effect.timeoutOption(Fiber.await(reading), "1 second")),
      Effect.andThen(end(terminal, child)),
      Effect.forkIn(scope),
    )

    return terminal
  })

  const open = (input: Runtime.OpenInput<Terminal>) =>
    Effect.gen(function* () {
      if (input.launch.harness !== PROGRAM)
        return yield* new Runtime.RuntimeError({
          code: "incompatible",
          message: `a bot runs with ${PROGRAM} only, not with ${input.launch.harness}`,
        })
      const childScope = yield* Scope.fork(scope)

      return yield* start(input, childScope).pipe(
        Scope.provide(childScope),
        Effect.onError((cause) => Scope.close(childScope, Exit.failCause(cause))),
        Effect.mapError(({ message }) => new Runtime.RuntimeError({ code: "failed", message })),
      )
    })

  return Runtime.define({
    id: BOT_RUNTIME,
    terminal: Terminal,
    open,
    send: () => new Runtime.RuntimeError({ code: "failed", message: "a bot has no terminal to type into" }),
    read: (terminal, lines) => Effect.map(childOf(terminal), ({ errors }) => errors.slice(-lines).join("\n")),
    process: (terminal) => Effect.map(childOf(terminal), ({ ended }) => ({ running: !ended })),
    close: (terminal) =>
      Effect.gen(function* () {
        yield* end(terminal, yield* childOf(terminal))
        children.delete(terminal.pid)
      }),
    events,
  })
})

const goOnAfterRestart = Effect.gen(function* () {
  const reactor = yield* Reactor.make
  const sessionStore = yield* SessionStore.Service
  const dispatch = yield* Dispatch.Service

  yield* reactor.on([ProcessEvent.Ended], ({ data }) =>
    Effect.gen(function* () {
      if (data.reason !== "restart") return
      const session = yield* sessionStore.getSession(Session.Id.make(data.sessionId))

      if (session !== undefined && isBot(session) && executionStateOf(session) === "open")
        yield* dispatch.reopen(session.id)
    }),
  )
})

export const node = LayerNode.make({
  name: "@vibest/BotRuntime",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const runtimes = yield* Runtimes.Service
      const runtime = yield* make
      yield* goOnAfterRestart
      yield* runtimes.transform((editor) => editor.add(runtime))
    }),
  ),
  deps: [
    Bus.node,
    SessionStore.node,
    Dispatch.node,
    Runtimes.node,
    Harness.node,
    BotClaude.node,
    PlatformNode.layout,
    PlatformNode.path,
    PlatformNode.childProcessSpawner,
  ],
})
