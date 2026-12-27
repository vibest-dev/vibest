import { VibestApi } from "@vibest/protocol/api"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { changedFacts, type Facts, type Report } from "@vibest/schema/harness-state"
import { PROJECT_HEADER, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import { liveText } from "@vibest/schema/live-text"
import type { Server } from "@vibest/schema/server"
import { Accepted } from "@vibest/schema/session"
import type { SessionModel } from "@vibest/schema/session-model"
import { PROTOCOL } from "@vibest/schema/version"
import {
  Cause,
  Config,
  Data,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Path,
  Predicate,
  Ref,
  Schedule,
  Schema,
  Semaphore,
  Stream,
} from "effect"
import { HttpApiClient } from "effect/http-api"

import { SocketConnector } from "./socket-connector.ts"
import { applyRequestHeaders, HttpConnector, withHeaders } from "./unix-http.ts"

export { HttpConnector, withHeaders } from "./unix-http.ts"

export type ClientServices = Layout | Path.Path | SocketConnector.Service | HttpConnector.Service

export const SHUTDOWN_DEADLINE = Duration.seconds(10)
export const SHUTDOWN_FLUSH = Duration.millis(1_500)
export const SERVER_START_TIMEOUT = Duration.sum(Duration.sum(SHUTDOWN_DEADLINE, SHUTDOWN_FLUSH), Duration.seconds(10))

export class ServerUnavailable extends Schema.TaggedError<ServerUnavailable>()("ServerUnavailable", {
  socket: Schema.String,
  message: Schema.String,
}) {}

export const stopByHand = (socket: string, pid: number | undefined) => {
  const p = pid === undefined ? "<pid>" : String(pid)

  return [
    `To replace it, check that \`ps -p ${p} -o command=\` shows vibestd run by vibest (\`…/bin/vibest\` or \`…/libexec/vibestd\`)${pid === undefined ? " (its PID is in vibestd.json next to the socket, not verified)" : ""},`,
    `stop it yourself with \`kill -TERM ${p}\`, wait until \`vibest server status\` shows it stopped on ${socket}, then run: vibest server start`,
  ].join(" ")
}

export const connect = (socket: string) =>
  Effect.flatMap(HttpConnector.Service, (makeHttp) =>
    HttpApiClient.makeWith(VibestApi, { httpClient: applyRequestHeaders(makeHttp(socket)), baseUrl: "http://vibest" }),
  )

export type VibestClient = Effect.Success<ReturnType<typeof connect>>

export type Claim =
  | { readonly _tag: "cli"; readonly projectId?: string }
  | {
      readonly _tag: "session"
      readonly sessionId: string
      readonly harness: string
      readonly harnessSessionId?: string
      readonly pluginVersion?: string
      readonly process?: string
    }

export const Claim = Data.taggedEnum<Claim>()

export const protocolHeaders = () => ({ [PROTOCOL_HEADER]: String(PROTOCOL) })

export const cliHeaders = (projectId?: string) => ({
  ...protocolHeaders(),
  ...(projectId !== undefined && { [PROJECT_HEADER]: projectId }),
})

const fromEnv = Effect.gen(function* () {
  const read = (name: string) =>
    Config.option(Config.String(name)).pipe(Effect.map((v) => Option.getOrUndefined(v) || undefined))

  return {
    process: yield* read("VIBEST_PROCESS_ID"),
    directory: (yield* Path.Path).resolve("."),
  }
}).pipe(
  Effect.tapCause((cause) => Effect.logDebug("session claim headers fell back to the request", cause)),
  Effect.orElseSucceed(() => ({})),
)

export const claimHeaders = (claim: Claim): Effect.Effect<Readonly<Record<string, string>>, never, Path.Path> =>
  Predicate.isTagged(claim, "cli")
    ? Effect.succeed(cliHeaders(claim.projectId))
    : Effect.map(fromEnv, (more) =>
        sessionHeaders({
          ...more,
          sessionId: claim.sessionId,
          harness: claim.harness,
          harnessSessionId: claim.harnessSessionId,
          pluginVersion: claim.pluginVersion,
          ...(claim.process !== undefined && { process: claim.process }),
        }),
      )

export const HOOK_TIMEOUT = Duration.seconds(2)
export const HOOK_RETRY_DELAY = Duration.millis(300)

const CONNECT_CODES = new Set(["ECONNREFUSED", "ENOENT"])

const untaken = (cause: unknown) => {
  if (Predicate.isTagged(cause, "ServerStopping")) return true

  if (!Predicate.hasProperty(cause, "reason")) return false

  if (!Predicate.isTagged(cause.reason, "TransportError") || !Predicate.hasProperty(cause.reason, "cause")) return false
  const socketCause = cause.reason.cause

  return (
    Predicate.hasProperty(socketCause, "code") &&
    Predicate.isString(socketCause.code) &&
    CONNECT_CODES.has(socketCause.code)
  )
}

export const hookCall = <A = void>(
  socket: string,
  headers: Readonly<Record<string, string>>,
  send: (client: VibestClient) => Effect.Effect<A, unknown>,
) => {
  const once = withHeaders(connect(socket).pipe(Effect.flatMap(send)), headers).pipe(
    Effect.timeout(HOOK_TIMEOUT),
    Effect.exit,
  )

  return Effect.gen(function* () {
    const first = yield* once

    if (Exit.isSuccess(first) || !Option.exists(Cause.findErrorOption(first.cause), untaken)) return first
    yield* Effect.sleep(HOOK_RETRY_DELAY)

    return yield* once
  })
}

const REPORT_PAUSES = ["1 second", "2 seconds", "4 seconds", "8 seconds", "15 seconds", "30 seconds"] as const

const UNANSWERED = ["ServerStopping", "HttpClientError", "TimeoutError"]

const unanswered = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) &&
  Option.exists(Cause.findErrorOption(exit.cause), (cause) => UNANSWERED.some((tag) => Predicate.isTagged(cause, tag)))

export const hookReport = (...call: Parameters<typeof hookCall>) =>
  Effect.gen(function* () {
    const again = Effect.gen(function* () {
      for (const pause of REPORT_PAUSES) {
        yield* Effect.sleep(pause)

        if (!unanswered(yield* hookCall(...call))) return
      }
    })

    if (unanswered(yield* hookCall(...call))) yield* Effect.forkScoped(again)
  })

export const stateReports = (socket: string, harness: string) =>
  Effect.gen(function* () {
    const told = yield* Ref.make<Facts>({})
    const inTurn = yield* Semaphore.make(1)

    const report = <E, R, E2, R2>(
      facts: Effect.Effect<Facts, E, R>,
      headers: Effect.Effect<Readonly<Record<string, string>>, E2, R2>,
      switched?: Report["switched"],
    ) =>
      Effect.gen(function* () {
        const now = yield* facts
        const changed = changedFacts(yield* Ref.get(told), now)

        if (switched === undefined && Object.keys(changed).length === 0) return
        const payload = { ...changed, ...(switched !== undefined && { switched }) }

        const sent = yield* hookCall(socket, yield* headers, (client) =>
          client["server.hook"]["hook.state"]({ params: { harness }, payload }),
        )

        if (Exit.isSuccess(sent)) yield* Ref.update(told, (before) => ({ ...before, ...now }))
      }).pipe(Effect.ignore, inTurn.withPermit)

    return { report, renew: inTurn.withPermit(Ref.set(told, {})) }
  })

export const clientLayer = (socket: SocketConnector.Interface, http: HttpConnector.Interface) =>
  Layer.mergeAll(
    Layout.layer,
    Layer.succeed(SocketConnector.Service, socket),
    Layer.succeed(HttpConnector.Service, http),
    Layer.effect(
      VibestCommand,
      Config.String("VIBEST_CLI_PATH").pipe(
        Config.map((cli) => [cli]),
        Config.withDefault(["vibest"]),
      ),
    ),
  )

export const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))

const decodeGuardDeny = Schema.decodeUnknownOption(Schema.Struct({ deny: Schema.String }))

export const decodeDeliveredIds = Schema.decodeUnknownOption(Schema.Struct({ ids: Schema.Array(Schema.Number) }))

export const decodeAccepted = Schema.decodeUnknownOption(Accepted)

declare const setTimeout: (fn: () => void, ms: number) => void

export const harnessHooks = (socket: string, harness: string) => ({
  prompt: (headers: Readonly<Record<string, string>>, event: Schema.Json) =>
    hookCall(socket, headers, (client) =>
      client["server.hook"]["hook.prompt"]({ params: { harness }, payload: encodeJson(event) }),
    ),
  executionEnd: (headers: Readonly<Record<string, string>>, event: Schema.JsonObject, executionId?: number) =>
    hookReport(socket, headers, (client) =>
      client["server.hook"]["hook.executionEnd"]({
        params: { harness },
        payload: encodeJson({ type: "execution.end", ...event, ...(executionId !== undefined && { executionId }) }),
      }),
    ),
  guard: (
    headers: Readonly<Record<string, string>>,
    call: { readonly tool_name: string; readonly tool_input: unknown; readonly cwd: string },
  ) =>
    hookCall(socket, headers, (client) =>
      client["server.hook"]["hook.guard"]({ params: { harness }, payload: encodeJson(call) }),
    ).pipe(
      Effect.map((exit) => {
        if (Exit.isFailure(exit))
          return `vibest could not check this tool call (${Cause.pretty(exit.cause)}); it is refused.`
        const denied = decodeGuardDeny(exit.value)

        return Option.isSome(denied) && denied.value.deny ? denied.value.deny : undefined
      }),
    ),
  live: (
    headers: Effect.Effect<Readonly<Record<string, string>>, never, ClientServices>,
    run: <A, E>(effect: Effect.Effect<A, E, ClientServices>) => Promise<A>,
  ) =>
    liveText(
      (payload) =>
        run(
          Effect.flatMap(headers, (h) =>
            withHeaders(
              Effect.flatMap(connect(socket), (client) =>
                client["server.hook"]["hook.live"]({ params: { harness }, payload }),
              ),
              h,
            ),
          ),
        ),
      (ms, wake) => void setTimeout(wake, ms),
    ),
})

export const subscribeInbox = <R>(
  claim: Effect.Effect<Claim>,
  handlers: {
    readonly onConnected: Effect.Effect<void, never, R>
    readonly onInterrupt: (executionId: number) => Effect.Effect<void, never, R>
    readonly onWake: (switchModel: SessionModel.Switch | undefined) => Effect.Effect<void, never, R>
  },
) =>
  Effect.flatMap(claim, (who) =>
    withVibest(who, (client) =>
      client["server.inbox"]["inbox.subscribe"]().pipe(
        Effect.tap(() => handlers.onConnected),
        Effect.flatMap((stream) =>
          Stream.runForEach(stream, (signal) =>
            signal.type === "interrupt"
              ? handlers.onInterrupt(signal.executionId)
              : handlers.onWake(signal.switchModel),
          ),
        ),
      ),
    ),
  ).pipe(
    Effect.retry({
      while: (e) => Predicate.isTagged(e, "HttpClientError") || Predicate.isTagged(e, "ServerUnavailable"),
      schedule: Schedule.spaced("2 seconds"),
    }),
    Effect.repeat(Schedule.spaced("2 seconds")),
  )

const pinged = (socket: string) =>
  connect(socket).pipe(
    Effect.flatMap((client) => Effect.map(client["server.server"]["server.ping"](), (ping) => ({ client, ping }))),
    Effect.timeout("1 second"),
    Effect.option,
    Effect.catchDefect(() =>
      Effect.succeed(Option.none<{ readonly client: VibestClient; readonly ping: Server.Info }>()),
    ),
  )

export const readPing = (socket: string) => pinged(socket).pipe(Effect.map(Option.map(({ ping }) => ping)))

export const probe = (socket: string) =>
  readPing(socket).pipe(
    Effect.map(Option.isSome),
    Effect.orElseSucceed(() => false),
  )

export const accepts = (socket: string) =>
  Effect.flatMap(SocketConnector.Service, (dial) => dial(socket)).pipe(
    Effect.flatMap((s) => s.reader),
    Effect.as(true),
    Effect.scoped,
    Effect.orElseSucceed(() => false),
    Effect.timeoutOrElse({ duration: "1 second", orElse: () => Effect.succeed(true) }),
  )

export const withVibest = <A, E, R>(claim: Claim, f: (client: VibestClient) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const layout = yield* Layout
    const up = yield* pinged(layout.socket)

    if (Option.isNone(up))
      return yield* new ServerUnavailable({
        socket: layout.socket,
        message: `vibestd is unreachable on ${layout.socket} (not running, or this process may not connect to its socket); check it with vibest server status, or start it with vibest server start`,
      })

    return yield* withHeaders(f(up.value.client), yield* claimHeaders(claim))
  }).pipe(Effect.scoped)
