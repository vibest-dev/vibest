import { pipeHttpClient } from "@vibest/client/pipe"
import { PhoneLink } from "@vibest/schema/phone-link"
import { Data, Deferred, Duration, Effect, Exit, FiberSet, Layer, Predicate, RcRef, Schema, type Scope } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import * as Socket from "effect/socket/Socket"

export interface Line {
  readonly read: () => Promise<Uint8Array>
  readonly write: (bytes: Uint8Array) => Promise<void>
  readonly closed: () => Promise<string>
  readonly close: () => void
}

export class LineFailed extends Data.TaggedError("LineFailed")<{ readonly message: string }> {}

export class LineRefused extends Data.TaggedError("LineRefused")<{ readonly message: string }> {}

export type Dial = Effect.Effect<Line, LineFailed, Scope.Scope>

const REFUSED = "(code 403)"
const REASON_WAIT = Duration.seconds(1)
const ANSWER_WAIT = Duration.seconds(20)
const ENDED = 1000

const textEncoder = new TextEncoder()
const writeInput = Schema.encodeEffect(Schema.fromJsonString(PhoneLink.RedeemInput))
const readRedeemed = Schema.decodeUnknownEffect(Schema.fromJsonString(PhoneLink.Redeemed))

export const dialed = (open: () => Promise<Line>): Dial =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: async (signal) => {
        const line = await open()

        if (signal.aborted) line.close()

        return line
      },
      catch: (cause) => new LineFailed({ message: cause instanceof Error ? cause.message : String(cause) }),
    }),
    (line) => Effect.sync(() => line.close()),
    { interruptible: true },
  )

const socketOf = (line: Line) => {
  const write = (chunk: Uint8Array | string | Socket.CloseEvent) =>
    Socket.isCloseEvent(chunk)
      ? Effect.sync(() => line.close())
      : Effect.tryPromise({
          try: () => line.write(Predicate.isString(chunk) ? textEncoder.encode(chunk) : chunk),
          catch: (cause) => new Socket.SocketError({ reason: new Socket.SocketWriteError({ cause }) }),
        })

  return Socket.make({
    reader: Effect.succeed({
      pull: Effect.tryPromise({
        try: () => line.read(),
        catch: (cause) => new Socket.SocketError({ reason: new Socket.SocketReadError({ cause }) }),
      }).pipe(
        Effect.flatMap((bytes) =>
          bytes.byteLength === 0
            ? Effect.fail(new Socket.SocketError({ reason: new Socket.SocketCloseError({ code: ENDED }) }))
            : Effect.succeed([bytes] as const),
        ),
      ),
      upgrade: Socket.SocketUpgradeError.unsupported,
    }),
    writer: Effect.succeed({ write, writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }) }),
  })
}

const reasonOf = (line: Line, error: { readonly message: string }) =>
  Effect.promise(() => line.closed()).pipe(
    Effect.timeoutOrElse({ duration: REASON_WAIT, orElse: () => Effect.succeed(error.message) }),
    Effect.flatMap((message) =>
      Effect.fail(message.includes(REFUSED) ? new LineRefused({ message }) : new LineFailed({ message })),
    ),
  )

interface Held {
  readonly http: HttpClient.HttpClient
  readonly cutOff: (
    error: HttpClientError.HttpClientError,
  ) => Effect.Effect<never, HttpClientError.HttpClientError | LineRefused>
}

export type Renewed = (renew: () => void) => () => void

export const lineLayer = (
  dial: Dial,
  renewed: Renewed = () => () => undefined,
  signedOut = false,
): Layer.Layer<HttpClient.HttpClient> =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const run = yield* FiberSet.makeRuntime()
      let refused = signedOut

      const held: RcRef.RcRef<Held, LineFailed | LineRefused> = yield* RcRef.make({
        acquire: Effect.gen(function* () {
          if (refused) return yield* new LineRefused({ message: "signed out" })
          const line = yield* dial
          const ended = yield* Deferred.make<void>()

          const http = yield* pipeHttpClient(socketOf(line), () => Deferred.doneUnsafe(ended, Exit.void)).pipe(
            Effect.catch((error) => reasonOf(line, error)),
          )

          yield* Effect.promise(() => line.closed()).pipe(
            Effect.map((message) => {
              refused = message.includes(REFUSED)
            }),
            Effect.raceFirst(Effect.andThen(Deferred.await(ended), Effect.sleep(REASON_WAIT))),
            Effect.andThen(Effect.sync(() => run(RcRef.invalidate(held)))),
            Effect.forkScoped,
          )

          const cutOff: Held["cutOff"] = (error) =>
            Deferred.isDoneUnsafe(ended)
              ? Effect.mapError(reasonOf(line, error), (reason) =>
                  Predicate.isTagged(reason, "LineRefused") ? reason : error,
                )
              : Effect.fail(error)

          return { http, cutOff }
        }),
        idleTimeToLive: Duration.infinity,
      })

      yield* Effect.acquireRelease(
        Effect.sync(() => renewed(() => run(RcRef.invalidate(held)))),
        (forget) => Effect.sync(forget),
      )

      return HttpClient.make((request) =>
        Effect.scoped(RcRef.get(held)).pipe(
          Effect.flatMap(({ http, cutOff }) => Effect.catch(http.execute(request), cutOff)),
          Effect.catchTag("LineRefused", () =>
            Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 401 }))),
          ),
          Effect.catchTag("LineFailed", (cause) =>
            Effect.fail(
              new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request, cause }) }),
            ),
          ),
        ),
      )
    }),
  )

export const redeemOver = (dial: Dial, input: PhoneLink.RedeemInput) =>
  Effect.gen(function* () {
    const line = yield* dial

    return yield* Effect.gen(function* () {
      const socket = socketOf(line)
      const reader = yield* socket.reader
      const writer = yield* socket.writer
      const decoder = new TextDecoder()
      let text = ""
      yield* writer.write(`${yield* writeInput(input)}\n`)

      while (!text.includes("\n"))
        for (const chunk of yield* reader.pull) text += Predicate.isString(chunk) ? chunk : decoder.decode(chunk)

      return yield* readRedeemed(text)
    }).pipe(Effect.catch((error) => reasonOf(line, error)))
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: ANSWER_WAIT,
      orElse: () => Effect.fail(new LineFailed({ message: "timed out" })),
    }),
  )
