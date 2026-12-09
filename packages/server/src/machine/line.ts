import { withHeaders } from "@vibest/client/client"
import { PIPE_BASE, type PipeClient, pipeHttpClient } from "@vibest/client/pipe"
import { App } from "@vibest/core/app"
import { Identity } from "@vibest/core/identity"
import { VibestApi } from "@vibest/protocol/api"
import type { ServerStopping, InvalidCaller, InvalidRequestError, ProtocolRejected } from "@vibest/protocol/errors"
import { GENERATION, remoteHeaders } from "@vibest/protocol/protocol"
import { Layout } from "@vibest/schema/layout"
import { MachineIncompatible, type MachineState, MachineUnavailable } from "@vibest/schema/machine"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Data, Duration, Effect, Match, Option, Predicate, Schema, Scope, Stream } from "effect"
import type * as Sse from "effect/encoding/Sse"
import type { HttpClient, HttpClientError } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import type * as Socket from "effect/socket/Socket"

import { advice, controlPath, install, sshArgv, wantsLogin } from "./ssh.ts"

export * as Line from "./line.ts"

export type PipeExit = { readonly code: number | undefined; readonly stderr: string }

export interface Pipe {
  readonly socket: Socket.Socket
  readonly exited: Effect.Effect<PipeExit>
}

export class MachineTransport extends Context.Service<
  MachineTransport,
  (argv: ReadonlyArray<string>) => Effect.Effect<Pipe, Error, Scope.Scope>
>()("vibest/MachineTransport") {}

export const machineTransportNode = LayerNode.unbound(MachineTransport)

export const EXIT_WAIT = Duration.seconds(1)

const LINE_CALLS = ["remote.hello", "remote.outbox", "remote.ack"]

export class MachineDown extends Schema.TaggedError<MachineDown>()("MachineDown", {
  message: Schema.String,
  stop: Schema.optional(Schema.Literals(["mismatch", "different", "login"])),
  held: Schema.optional(Schema.Boolean),
}) {}

export const exitReason = (name: string, exit: PipeExit) => {
  if (exit.code === 127) return `vibest is not installed on ${name}`
  const last = exit.stderr.trim().split("\n").at(-1)?.trim()

  return last || `ssh exited ${exit.code ?? "on a signal"}`
}

export type LineError =
  | HttpClientError.HttpClientError
  | Schema.SchemaError
  | Sse.Retry
  | Sse.SseError
  | InvalidRequestError
  | ProtocolRejected
  | ServerStopping
  | InvalidCaller
  | MachineDown

const LINE_TAGS: Record<LineError["_tag"], true> = {
  HttpClientError: true,
  SchemaError: true,
  Retry: true,
  SseError: true,
  InvalidRequestError: true,
  ProtocolRejected: true,
  ServerStopping: true,
  InvalidCaller: true,
  MachineDown: true,
}

export class MachineRejected extends Data.TaggedError("MachineRejected")<{
  readonly machine: string
  readonly message: string
  readonly defect: boolean
}> {}

export const unrejected = <E>(e: E | MachineRejected): E | MachineUnavailable =>
  e instanceof MachineRejected
    ? new MachineUnavailable({ machine: e.machine, state: "connected", message: e.message })
    : e

export const isLineError = (e: unknown): e is LineError =>
  Predicate.hasProperty(e, "_tag") && Predicate.isString(e._tag) && Object.hasOwn(LINE_TAGS, e._tag)

export interface Link {
  readonly client: PipeClient
  readonly http: HttpClient.HttpClient
  readonly call: <A, E>(
    effect: Effect.Effect<A, E | LineError>,
  ) => Effect.Effect<A, Exclude<E, LineError> | MachineUnavailable | MachineIncompatible | MachineRejected>
  readonly stream: <A, E>(
    stream: Stream.Stream<A, E | LineError>,
  ) => Stream.Stream<A, Exclude<E, LineError> | MachineUnavailable | MachineIncompatible>
  readonly exited: Effect.Effect<PipeExit>
  readonly name: string
  readonly offered: ReadonlySet<string>
  readonly version: string
  readonly advice: string
}

export const opener = Effect.gen(function* () {
  const transport = yield* MachineTransport
  const self = yield* Identity.Service
  const { version: here } = yield* App.Service
  const layout = yield* Layout

  return (name: string, target: string, saved = true) =>
    Effect.gen(function* () {
      const pipe = yield* transport(sshArgv(target, controlPath(layout.home, target))).pipe(
        Effect.mapError((e) => new MachineDown({ message: `cannot run ssh: ${e.message}` })),
      )

      const lineDown = (exit: PipeExit) =>
        exit.code === 127
          ? new MachineDown({ message: `${exitReason(name, exit)}; ${install(name, saved)}`, stop: "mismatch" })
          : wantsLogin(exit.stderr)
            ? new MachineDown({
                message: `${target} wants a login typed by a person (a password or a code)`,
                stop: "login",
              })
            : new MachineDown({ message: exitReason(name, exit) })

      const ended = pipe.exited.pipe(Effect.map((exit) => lineDown(exit).message))

      const down = (cause: unknown) =>
        ended.pipe(
          Effect.timeoutOption(EXIT_WAIT),
          Effect.map((reason) =>
            Option.getOrElse(reason, () =>
              cause instanceof Error && cause.message !== "" ? cause.message : `the connection to ${name} failed`,
            ),
          ),
        )

      const unavailable = (message: string, state: MachineState = "connecting") =>
        Effect.fail(new MachineUnavailable({ machine: name, state, message }))

      const rejected = (message: string) =>
        Effect.fail(
          new MachineRejected({
            machine: name,
            message: `${name} rejected it: ${message}; when ${name} runs another vibest release, updating one side (vibest update) may help`,
            defect: false,
          }),
        )

      const kept = (message: string) => Effect.fail(new MachineRejected({ machine: name, message, defect: true }))

      const unread = (message: string) =>
        kept(`${name} answered and this vibestd could not read the answer (${message}); it may have arrived`)

      const answered = (e: HttpClientError.HttpClientError, status: number) =>
        status >= 500
          ? kept(`${name} failed on it (${e.message}); its vibestd log says why`)
          : status >= 400
            ? rejected(e.message)
            : unread(e.message)

      const recover =
        (lost: (reason: string) => string) =>
        (e: LineError): Effect.Effect<never, MachineUnavailable | MachineIncompatible | MachineRejected> =>
          Match.value(e).pipe(
            Match.tagsExhaustive({
              HttpClientError: (e) =>
                e.response === undefined
                  ? Effect.flatMap(down(e), (reason) => unavailable(lost(reason)))
                  : answered(e, e.response.status),
              SchemaError: (e) => unread(e.message),
              Retry: (e) => Effect.flatMap(down(e), (reason) => unavailable(lost(reason))),
              SseError: (e) => Effect.flatMap(down(e), (reason) => unavailable(lost(reason))),
              InvalidRequestError: (e) => rejected(e.message),
              MachineDown: (e) => unavailable(lost(e.message)),
              ProtocolRejected: (e) =>
                Effect.fail(new MachineIncompatible({ machine: name, message: `${name}: ${e.message}` })),
              ServerStopping: (e) => unavailable(`${name}: ${e.message}`),
              InvalidCaller: (e) => unavailable(`${name}: ${e.message}`, "connected"),
            }),
          )

      const gone = Effect.flatMap(pipe.exited, (exit) => Effect.fail(lineDown(exit)))

      const line =
        (lost: (reason: string) => string) =>
        <A, E>(effect: Effect.Effect<A, E | LineError>) =>
          Effect.catchIf(Effect.raceFirst(effect, gone), isLineError, recover(lost))

      const stream = <A, E>(s: Stream.Stream<A, E | LineError>) =>
        s.pipe(
          Stream.interruptWhen(gone),
          Stream.catchIf(isLineError, (e) =>
            Stream.fromEffect(
              recover(
                (reason) =>
                  `lost the line to ${name} during the call (${reason}); it may have happened there; check, then retry`,
              )(e).pipe(Effect.mapError(unrejected)),
            ),
          ),
        )

      const call = line(
        (reason) =>
          `lost the line to ${name} during the call (${reason}); it may have happened there; check, then retry`,
      )

      const opening = line((reason) => reason)

      const http = yield* Effect.raceFirst(pipeHttpClient(pipe.socket), gone).pipe(
        Effect.catch((e) => {
          if (Predicate.isTagged(e, "MachineDown")) return Effect.fail(e)

          if (Predicate.isTagged(e, "PipeIncompatible") && !e.message.startsWith("pipe closed"))
            return Effect.fail(
              new MachineDown({
                message: `${name} ${e.message}; check its shell startup files: nothing may print to stdout before vibest connect`,
              }),
            )

          return pipe.exited.pipe(
            Effect.timeoutOption(EXIT_WAIT),
            Effect.flatMap((exit) =>
              Effect.fail(
                Option.match(exit, {
                  onNone: () =>
                    new MachineDown({
                      message: e instanceof Error && e.message !== "" ? e.message : `the connection to ${name} failed`,
                    }),
                  onSome: lineDown,
                }),
              ),
            ),
          )
        }),
      )

      const client = yield* HttpApiClient.makeWith(VibestApi, { httpClient: http, baseUrl: PIPE_BASE })
      const failed = (e: { readonly message: string }) => new MachineDown({ message: e.message })
      const ping = yield* opening(client["server.server"]["server.ping"]()).pipe(Effect.mapError(failed))

      if (ping.generation !== GENERATION)
        return yield* new MachineDown({
          message: `${name} runs vibest ${ping.version} (generation ${ping.generation ?? "none"}, this machine ${GENERATION}); ${advice(name, ping.version, here, saved)}`,
          stop: "mismatch",
        })

      const offered = new Set(ping.remote)
      const lacking = LINE_CALLS.find((op) => !offered.has(op))

      if (lacking !== undefined)
        return yield* new MachineDown({
          message: `${name} runs vibest ${ping.version}, which has no ${lacking}; ${advice(name, ping.version, here, saved)}`,
          stop: "mismatch",
        })

      const hello = yield* opening(
        withHeaders(
          client["server.remote"]["remote.hello"]({ payload: { id: self.id, name: self.name, callsMe: name } }),
          remoteHeaders(self.id),
        ),
      ).pipe(Effect.mapError(failed))

      return {
        hello,
        version: ping.version,
        link: {
          client,
          http,
          call,
          stream,
          exited: pipe.exited,
          name,
          offered,
          version: ping.version,
          advice: advice(name, ping.version, here),
        } satisfies Link,
      }
    })
})

export type Open = Effect.Success<typeof opener>

export type Opened = Effect.Success<ReturnType<Open>>
