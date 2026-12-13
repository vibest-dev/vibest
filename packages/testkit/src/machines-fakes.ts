import stream from "node:stream"

import { cliHeaders, connect, withHeaders } from "@vibest/client/client"
import { stdioSocket } from "@vibest/client/pipe"
import type { SocketConnector } from "@vibest/client/socket-connector"
import type { Bus } from "@vibest/core/bus"
import { actorOfRow, type ActorSql } from "@vibest/core/database/rows"
import { Identity } from "@vibest/core/identity"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { RemoteStore } from "@vibest/core/remote/store"
import type { RunInput, Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { servePipe } from "@vibest/platform-bun/pipe-server"
import { peerHeaders, sessionHeaders } from "@vibest/protocol/protocol"
import { Actor } from "@vibest/schema/event"
import { randomId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import type { Line } from "@vibest/server/machine/line"
import { Array as Arr, Cause, Clock, Deferred, Effect, Exit, Layer, Option, Predicate, Schema, Stream } from "effect"
import * as Socket from "effect/socket/Socket"
import { SqlClient } from "effect/sql"

import { FakeGit, newSessionId, tempDirectory, type TestOptions, until } from "./fakes.ts"
import { served } from "./rpc-helpers.ts"

export { served }

type Pipes = {
  readonly cut: Effect.Effect<void>
  readonly hold: Effect.Effect<void>
  readonly open: { on: boolean }
}

type Route = {
  socket?: string
  banner?: string
  exit?: { readonly code: number; readonly stderr: string }
  readonly pipes: Array<Pipes>
  rewrites?: Array<Rewrite>
  gate?: Deferred.Deferred<void>
}

export interface Rewrite {
  readonly toServer: boolean
  readonly from: string
  readonly to: string
}

const rewritten = (rewrites: ReadonlyArray<Rewrite>, toServer: boolean, chunk: Uint8Array) => {
  const active = rewrites.filter((r) => r.toServer === toServer)

  if (active.length === 0) return chunk
  const text = Buffer.from(chunk).toString("latin1")
  const next = active.reduce((acc, r) => acc.replaceAll(r.from, r.to), text)

  return next === text ? chunk : new Uint8Array(Buffer.from(next, "latin1"))
}

const closed = () => new Socket.SocketError({ reason: new Socket.SocketReadError({ cause: new Error("pipe closed") }) })

export class Net {
  readonly routes = new Map<string, Route>()
  readonly argv: Array<ReadonlyArray<string>> = []

  route(host: string, socket: string) {
    const route = this.routes.get(host) ?? { pipes: [] }
    route.socket = socket
    delete route.exit
    this.routes.set(host, route)

    return route
  }

  fail(host: string, code: number, stderr: string) {
    const route = this.routes.get(host) ?? { pipes: [] }
    route.exit = { code, stderr }
    this.routes.set(host, route)
  }

  banner(host: string, text: string | undefined) {
    const route = this.routes.get(host) ?? { pipes: [] }

    if (text === undefined) delete route.banner
    else route.banner = text
    this.routes.set(host, route)
  }

  rewrite(host: string, rewrite: Rewrite) {
    if (rewrite.from.length !== rewrite.to.length) throw new Error("a rewrite keeps the frame length")
    const route = this.routes.get(host) ?? { pipes: [] }
    const rewrites = (route.rewrites ??= [])
    rewrites.push(rewrite)
    this.routes.set(host, route)

    return () => {
      rewrites.splice(rewrites.indexOf(rewrite), 1)
    }
  }

  gate(host: string) {
    const route = this.routes.get(host) ?? { pipes: [] }
    const gate = Deferred.makeUnsafe<void>()
    route.gate = gate
    this.routes.set(host, route)

    return Deferred.succeed(gate, undefined).pipe(Effect.andThen(Effect.sync(() => delete route.gate)))
  }

  open(host: string) {
    return (this.routes.get(host)?.pipes ?? []).filter((p) => p.open.on).length
  }

  cutAll(host: string) {
    return Effect.forEach(this.routes.get(host)?.pipes ?? [], (p) => p.cut, { discard: true })
  }

  transport(_dial?: SocketConnector.Interface): Line.MachineTransport["Service"] {
    const { argv: seen, routes } = this

    return (argv) =>
      Effect.gen(function* () {
        seen.push([...argv])
        const host = argv.at(-2)!
        const route = routes.get(host)

        if (route?.gate !== undefined) yield* Deferred.await(route.gate)

        if (route?.socket === undefined || route.exit !== undefined) {
          const exit = route?.exit ?? { code: 255, stderr: `ssh: Could not resolve hostname ${host}` }

          return {
            socket: Socket.make({
              reader: Effect.fail(closed()),
              writer: Effect.succeed({ write: () => Effect.void, writeAll: () => Effect.void }),
            }),
            exited: Effect.succeed(exit),
          }
        }

        const clientToServer = new stream.PassThrough()
        const serverToClient = new stream.PassThrough()

        if (route.banner !== undefined) serverToClient.write(route.banner)
        yield* Effect.forkScoped(
          servePipe(route.socket, { stdin: clientToServer, stdout: serverToClient }).pipe(Effect.ignore),
        )

        const inner = yield* stdioSocket({
          readable: stream.Readable.toWeb(serverToClient) as ReadableStream<Uint8Array>,
          writable: stream.Writable.toWeb(clientToServer) as WritableStream<Uint8Array>,
        })

        const cut = yield* Deferred.make<void>()
        const open = { on: true }

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            open.on = false
            Deferred.doneUnsafe(cut, Exit.void)
            clientToServer.destroy()
            serverToClient.destroy()
          }),
        )

        const held = { on: false }

        const toServer = (chunk: Uint8Array | string) =>
          chunk instanceof Uint8Array ? rewritten(route.rewrites ?? [], true, chunk) : chunk

        route.pipes.push({
          cut: Deferred.succeed(cut, undefined).pipe(Effect.asVoid),
          hold: Effect.sync(() => (held.on = true)),
          open,
        })
        const failOnCut = Deferred.await(cut).pipe(Effect.andThen(Effect.fail(closed())))

        const socket = Socket.make({
          reader: Effect.map(inner.reader, (r) => ({
            pull: Effect.suspend(() =>
              held.on
                ? Effect.never
                : r.pull.pipe(
                    Effect.flatMap((chunk) =>
                      held.on
                        ? Effect.never
                        : Effect.succeed(
                            Arr.map(chunk, (part) =>
                              part instanceof Uint8Array ? rewritten(route.rewrites ?? [], false, part) : part,
                            ),
                          ),
                    ),
                  ),
            ).pipe(Effect.raceFirst(failOnCut)),
            upgrade: r.upgrade,
          })),
          writer: Effect.map(inner.writer, (w) => ({
            write: (chunk: Uint8Array | string | Socket.CloseEvent) =>
              held.on ? Effect.void : w.write(chunk instanceof Uint8Array ? toServer(chunk) : chunk),
            writeAll: (chunks: readonly [Uint8Array | string, ...Array<Uint8Array | string>]) =>
              held.on ? Effect.void : w.writeAll([toServer(chunks[0]), ...chunks.slice(1).map(toServer)]),
          })),
        })

        return {
          socket,
          exited: Deferred.await(cut).pipe(Effect.as({ code: 255, stderr: `Connection to ${host} closed.` })),
        }
      })
  }
}

export const peerSession = {
  agent: "general",
  harnessId: "pi" as const,
  provider: null,
  model: null,
  harnessSessionId: null,
  runtime: "fake",
  terminal: null,
  status: "unknown" as const,
  startedAt: null,
  exitedAt: null,
  executionState: "none" as const,
  executionPromptedAt: 0,
}

export const fakeRuns =
  (runs: Array<RunInput>, terminal: (input: RunInput, id: string) => string = () => "") =>
  (sessions: Session.Interface, sessionStore: SessionStore.Interface, bus: Bus.Interface) => ({
    ...sessions,
    run: (input: RunInput) =>
      Effect.gen(function* () {
        runs.push(input)
        const id = input.id ?? newSessionId()
        const at = yield* Clock.currentTimeMillis
        const t = terminal(input, id)

        const inserted = yield* bus
          .transaction(
            Effect.gen(function* () {
              const written = yield* sessionStore.insertSession(
                {
                  ...peerSession,
                  id,
                  name: input.name,
                  createdAt: at,
                  lastActiveAt: at,
                  runtime: input.runtime ?? peerSession.runtime,
                  terminal: t === "" ? null : { id: t },
                },
                input.projectId,
                {
                  cwd: input.root,
                  task: input.prompt,
                  parentSessionId: input.parentSessionId,
                  request: input.request,
                  origin: input.origin,
                },
              )

              if (written === true && t === "")
                yield* sessionStore.startProcess(id, { harness: "pi", runtime: input.runtime ?? peerSession.runtime })

              return written
            }),
          )
          .pipe(Effect.orDie)

        const before = Predicate.isObject(inserted) && "id" in inserted ? inserted : undefined

        return {
          sessionId: before?.id ?? id,
          harness: "pi" as const,
          provider: undefined,
          model: undefined,
          runtime: input.runtime ?? peerSession.runtime,
          decisions: {},
          trace: [],
        }
      }),
  })

export const A_ENTRY = "ses_aaaaaaaaaaaaaaaaaaaaaaaaaa"
export const REMOTE = "git@example.com:o/r.git"
export const COMMIT = "0123456789abcdef0123456789abcdef01234567"
export const REPOSITORY = { origin: REMOTE, head: COMMIT, commits: [COMMIT] }

type DefaultServed = Layer.Success<ReturnType<typeof served>>

export type Served = typeof served

export const repoStackFrom = <A, E, R>(
  makeServed: DefaultServed extends A ? (options?: TestOptions) => Layer.Layer<A, E, R> : never,
  net?: Net,
  options: TestOptions = {},
  remote = REMOTE,
) =>
  Effect.gen(function* () {
    const runs: Array<RunInput> = []
    const transport = net === undefined ? {} : { transport: net.transport() }
    const layer = makeServed({ ...transport, ...options, sessions: options.sessions ?? fakeRuns(runs) })
    const context = yield* Layer.build(layer)

    const run = <Success, Error, Req>(effect: Effect.Effect<Success, Error, Req>) =>
      Effect.provideContext(effect, context)

    const layout = yield* run(Layout)

    const db = {
      project: yield* run(ProjectStore.Service),
      session: yield* run(SessionStore.Service),
      inbox: yield* run(InboxStore.Service),
      remote: yield* run(RemoteStore.Service),
    }

    const directory = yield* tempDirectory("vibest-b-checkout-")
    yield* (yield* run(FakeGit)).repository(directory, { ...REPOSITORY, origin: remote })
    const project = yield* db.project.createProject(directory, [{ path: directory, url: remote }])
    const raw = yield* connect(layout.socket)
    const cli = <Success, Error>(effect: Effect.Effect<Success, Error>) => withHeaders(effect, cliHeaders())

    const as = (remote: string, aProject: string, by = A_ENTRY) =>
      Effect.gen(function* () {
        yield* withHeaders(
          raw["server.remote"]["remote.hello"]({
            payload: { machineId: remote, name: `a-${remote.slice(0, 4)}`, callsMe: "mb" },
          }),
          peerHeaders(remote),
        )

        const call = <Success, Error>(effect: Effect.Effect<Success, Error>) =>
          withHeaders(effect, peerHeaders(remote, { projectId: aProject, ...(by !== "user" && { sessionId: by }) }))

        return Object.assign(call, {
          outbox: Stream.unwrap(
            withHeaders(
              raw["server.remote"]["remote.outbox"](),
              peerHeaders(remote, { projectId: aProject, ...(by !== "user" && { sessionId: by }) }),
            ),
          ),
        })
      })

    const start = (
      call: <Success, Error>(effect: Effect.Effect<Success, Error>) => Effect.Effect<Success, Error>,
      request = randomId(),
    ) =>
      call(
        raw["server.remote"]["remote.run"]({
          payload: {
            agent: "general",
            title: "do it",
            start: { repository: REMOTE, commit: COMMIT },
            prompt: "do it",
            requestId: request,
          },
        }),
      )

    return { run, db, raw, cli, as, start, runs, directory, project, layout, id: (yield* run(Identity.Service)).id }
  })

export const repoStack = (net?: Net, options: TestOptions = {}, remote = REMOTE, makeServed: Served = served) =>
  repoStackFrom(makeServed, net, options, remote)

export const entryOn = <
  S extends {
    readonly project: string
    readonly db: Pick<Effect.Success<ReturnType<typeof repoStack>>["db"], "session">
  },
>(
  stack: S,
) =>
  Effect.gen(function* () {
    const started = yield* stack.db.session.startRoot(
      stack.project,
      "pi",
      {
        runtime: "fake",
        target: { id: "main-pane" },
      },
      { agent: "coordinator" },
    )

    const asEntry = <A, E>(effect: Effect.Effect<A, E>) =>
      withHeaders(effect, sessionHeaders({ sessionId: started.sessionId, projectId: stack.project }))

    return { entryId: started.sessionId, asEntry }
  })

export const ssh = (destination: string) => ({ type: "ssh", destination }) as const

export const onB = (address: string) => address.slice(address.indexOf("/") + 1)

export const twoMachines = (
  options: { readonly a?: TestOptions; readonly b?: TestOptions; readonly servedA?: Served } = {},
) =>
  Effect.gen(function* () {
    const net = new Net()
    const a = yield* repoStack(net, options.a, REMOTE, options.servedA)
    const b = yield* repoStack(net, options.b)
    net.route("b-host", b.layout.socket)
    const { entryId, asEntry } = yield* entryOn(a)
    yield* a.cli(
      a.raw["server.machine"]["machine.add"]({
        payload: { name: "mb", target: ssh("b-host") },
      }),
    )
    yield* until(
      a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
      (rows) => rows[0]?.status === "connected",
    )

    return { net, a, b, entryId, asEntry }
  })

export const twoMachinesFrom = <A, E, R>(
  servedA: DefaultServed extends A ? (options?: TestOptions) => Layer.Layer<A, E, R> : never,
  options: { readonly a?: TestOptions; readonly b?: TestOptions } = {},
) =>
  Effect.gen(function* () {
    const net = new Net()
    const a = yield* repoStackFrom(servedA, net, options.a, REMOTE)
    const b = yield* repoStack(net, options.b)
    net.route("b-host", b.layout.socket)
    const { entryId, asEntry } = yield* entryOn(a)
    yield* a.cli(
      a.raw["server.machine"]["machine.add"]({
        payload: { name: "mb", target: ssh("b-host") },
      }),
    )
    yield* until(
      a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
      (rows) => rows[0]?.status === "connected",
    )

    return { net, a, b, entryId, asEntry }
  })

const decodeActor = Schema.decodeUnknownSync(Actor)

export const sendersTo = (recipient: string, which: "task" | "send" | "notice" = "send") =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => {
    const task = sql`EXISTS (SELECT 1 FROM session s WHERE s.id = inbox.recipient_session_id AND s.message_id = inbox.id)`
    const notice = sql`sender_type = 'vibest'`
    const send = sql`sender_type != 'vibest' AND NOT EXISTS (SELECT 1 FROM session s WHERE s.id = inbox.recipient_session_id AND s.message_id = inbox.id)`
    let where = send

    if (which === "task") where = task

    if (which === "notice") where = notice

    return sql<ActorSql>`SELECT sender_type, sender_session_id, sender_agent, sender_title, sender_machine,
        sender_plugin FROM inbox WHERE recipient_session_id = ${recipient} AND ${where} ORDER BY id`
  }).pipe(Effect.map((rows) => rows.map((row) => decodeActor(actorOfRow(row)))))

export const inboxOf = (recipient: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql<{
        content: string
        senderType: string
      }>`SELECT text AS content, sender_type FROM inbox WHERE recipient_session_id = ${recipient} ORDER BY id`,
  )

export const outboxRows = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) =>
    sql<{
      machineId: string
      sessionId: string
    }>`SELECT o.machine_id, o.session_id FROM outbox o LEFT JOIN session s ON s.id = o.session_id
        WHERE o.acked_at IS NULL AND s.ended_at IS NULL ORDER BY o.created_at`,
)

export const remotes = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<{ id: string; name: string }>`SELECT id, name FROM remote ORDER BY id`,
)

export const failureTag = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit)
    ? Option.match(Cause.findErrorOption(exit.cause), {
        onNone: () => "defect",
        onSome: (e) => (e as { readonly _tag: string })._tag,
      })
    : "success"
