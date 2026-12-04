import os from "node:os"

import { Cause, Deferred, Duration, Effect, Queue, Schema, type Scope, Stream } from "effect"

export class RexError extends Schema.TaggedError<RexError>()("RexError", {
  method: Schema.String,
  code: Schema.String,
  message: Schema.String,
}) {}

export interface Pushed {
  readonly type: string
  readonly payload: unknown
}

export interface Connection {
  readonly revision: number
  readonly call: (method: string, payload: Schema.JsonObject) => Effect.Effect<unknown, RexError>
  readonly pushed: Stream.Stream<Pushed, RexError>
}

const Incoming = Schema.Struct({
  type: Schema.String,
  id: Schema.optional(Schema.String),
  payload: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Struct({ code: Schema.String, message: Schema.String })),
  api_server_revision: Schema.optional(Schema.Number),
})

const decodeIncoming = Schema.decodeUnknownEffect(Schema.fromJsonString(Incoming))

export const API_REVISION = 18

const SUBPROTOCOL = "rex.control.v1"

const OPEN_TIMEOUT = Duration.seconds(5)
const CALL_TIMEOUT = Duration.seconds(30)

const PLATFORM = os.platform() === "darwin" ? "macos" : os.platform()

export const connect = (socketPath: string): Effect.Effect<Connection, RexError, Scope.Scope> =>
  Effect.gen(function* () {
    const unreachable = (method: string, message: string) =>
      new RexError({ method, code: "unreachable", message: `${socketPath}: ${message}` })

    const incoming = yield* Queue.unbounded<string, RexError>()

    const ws = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const socket = new WebSocket(`ws+unix://${socketPath}:/api/control`, [SUBPROTOCOL])
        socket.addEventListener("message", (event) => Queue.offerUnsafe(incoming, String(event.data)))
        socket.addEventListener("close", () =>
          Queue.failCauseUnsafe(incoming, Cause.fail(unreachable("read", "the server closed the connection"))),
        )

        return socket
      }),
      (socket) => Effect.sync(() => socket.close()),
    )

    yield* Effect.callback<void, RexError>((resume) => {
      ws.addEventListener("open", () => resume(Effect.void), { once: true })
      ws.addEventListener("error", () => resume(Effect.fail(unreachable("connect", "no WebSocket upgrade"))), {
        once: true,
      })
    }).pipe(
      Effect.timeoutOrElse({
        duration: OPEN_TIMEOUT,
        orElse: () => Effect.fail(unreachable("connect", "no WebSocket upgrade")),
      }),
    )

    const pending = new Map<string, Deferred.Deferred<unknown, RexError>>()
    const pushed = yield* Queue.unbounded<Pushed, RexError>()
    const welcome = yield* Deferred.make<number, RexError>()
    let nextId = 0
    let closed: RexError | undefined
    let welcomed = false

    const route = (text: string) =>
      decodeIncoming(text).pipe(
        Effect.flatMap((m) => {
          if (m.type === "welcome") {
            welcomed = true

            return Deferred.succeed(welcome, m.api_server_revision ?? 0)
          }

          if (m.type === "error" && !welcomed)
            return Deferred.fail(
              welcome,
              new RexError({
                method: "hello",
                code: "incompatible",
                message: `${socketPath}: ${m.error?.message ?? "the server refused the hello"}`,
              }),
            )

          if (m.type === "response" && m.id !== undefined) {
            const waiter = pending.get(m.id)

            if (waiter === undefined) return Effect.void

            return m.error === undefined
              ? Deferred.succeed(waiter, m.payload)
              : Deferred.fail(waiter, new RexError({ method: m.id, code: m.error.code, message: m.error.message }))
          }

          if (m.type === "event" || m.type === "error") return Queue.offer(pushed, { type: m.type, payload: m.payload })

          return Effect.void
        }),
        Effect.ignore,
      )

    const lost = (error: RexError) =>
      Effect.gen(function* () {
        closed = error

        for (const waiter of pending.values()) yield* Deferred.fail(waiter, error)
        yield* Deferred.fail(welcome, error)
        yield* Queue.fail(pushed, error)
      })

    yield* Stream.fromQueue(incoming).pipe(Stream.runForEach(route), Effect.catch(lost), Effect.forkScoped)

    ws.send(
      JSON.stringify({
        type: "hello",
        api_revision: API_REVISION,
        client: { kind: "cli", name: "vibest", version: "0", platform: PLATFORM },
      }),
    )

    const revision = yield* Deferred.await(welcome).pipe(
      Effect.timeoutOrElse({
        duration: OPEN_TIMEOUT,
        orElse: () => Effect.fail(unreachable("connect", "no welcome")),
      }),
    )

    const call = (method: string, payload: Schema.JsonObject) =>
      Effect.suspend(() => {
        const id = `vibest-${++nextId}`

        return request(id, method, payload).pipe(Effect.ensuring(Effect.sync(() => pending.delete(id))))
      })

    const request = (id: string, method: string, payload: Schema.JsonObject) =>
      Effect.gen(function* () {
        if (closed !== undefined) return yield* new RexError({ method, code: closed.code, message: closed.message })
        const waiter = yield* Deferred.make<unknown, RexError>()
        pending.set(id, waiter)
        ws.send(JSON.stringify({ type: "request", id, method, payload }))

        return yield* Deferred.await(waiter).pipe(
          Effect.mapError((e) => (e.method === id ? new RexError({ method, code: e.code, message: e.message }) : e)),
          Effect.timeoutOrElse({
            duration: CALL_TIMEOUT,
            orElse: () => Effect.fail(unreachable(method, `no answer within ${Duration.format(CALL_TIMEOUT)}`)),
          }),
        )
      })

    return { revision, call, pushed: Stream.fromQueue(pushed) } satisfies Connection
  })
