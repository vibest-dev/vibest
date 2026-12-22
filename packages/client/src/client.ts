import { VibestApi } from "@vibest/protocol/api"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { PROJECT_HEADER, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import type { Server } from "@vibest/schema/server"
import { PROTOCOL } from "@vibest/schema/version"
import {
  Cause,
  Config,
  Data,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Option,
  Path,
  Predicate,
  Schedule,
  Schema,
  Stream,
} from "effect"
import { HttpApiClient } from "effect/http-api"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { SocketConnector } from "./socket-connector.ts"
import { applyRequestHeaders, HttpConnector, withHeaders } from "./unix-http.ts"

export { HttpConnector, withHeaders, withStreamHeaders } from "./unix-http.ts"

export type ClientServices =
  | Layout
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | SocketConnector.Service
  | HttpConnector.Service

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

export const claimHeaders = (claim: Claim) =>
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

const notConnected = (cause: unknown) => {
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

    if (Exit.isSuccess(first) || !Option.exists(Cause.findErrorOption(first.cause), notConnected)) return first
    yield* Effect.sleep(HOOK_RETRY_DELAY)

    return yield* once
  })
}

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

export const awaitServer = (socket: string) =>
  probe(socket).pipe(
    Effect.repeat({ until: (up) => up, schedule: Schedule.spaced("200 millis") }),
    Effect.timeoutOrElse({ duration: SERVER_START_TIMEOUT, orElse: () => Effect.succeed(false) }),
  )

export const accepts = (socket: string) =>
  Effect.flatMap(SocketConnector.Service, (dial) => dial(socket)).pipe(
    Effect.flatMap((s) => s.reader),
    Effect.as(true),
    Effect.scoped,
    Effect.orElseSucceed(() => false),
    Effect.timeoutOrElse({ duration: "1 second", orElse: () => Effect.succeed(true) }),
  )

export const spawnServer = (command: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const layout = yield* Layout
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    yield* Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make(
          "sh",
          [
            "-c",
            'mkdir -p "$1" && log=$2 && shift 2 && { "$@" >>"$log" 2>&1 & }',
            "sh",
            layout.home,
            layout.log,
            ...command,
            "server",
            "start",
          ],
          {
            cwd: "/",
            detached: true,
            extendEnv: true,
            stdin: "ignore",
            stdout: "ignore",
            stderr: "pipe",
          },
        ),
      )

      yield* handle.unref

      const [said, code] = yield* Effect.all([Stream.mkString(Stream.decodeText(handle.stderr)), handle.exitCode], {
        concurrency: "unbounded",
      })

      if (code !== 0)
        return yield* Effect.fail(new Error(`vibestd was not started (exit ${code}): ${said.trim() || "no output"}`))
    }).pipe(
      Effect.scoped,
      Effect.mapError((e) => new ServerUnavailable({ socket: layout.socket, message: e.message })),
    )
  })

export const startServer = Effect.gen(function* () {
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem

  const logAt = yield* fs.stat(layout.log).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => 0),
  )

  yield* spawnServer(yield* VibestCommand)

  if (yield* awaitServer(layout.socket)) return
  const bytes = yield* fs.readFile(layout.log).pipe(Effect.orElseSucceed(() => new Uint8Array()))
  const from = bytes.length < logAt ? 0 : logAt
  const text = Array.from(bytes.subarray(from), (b) => String.fromCharCode(b)).join("")

  const tagged = text
    .split("\n")
    .map((line) => /^([A-Z][A-Za-z0-9]*): (.+)$/.exec(line.trim()))
    .filter((m) => m !== null)
    .at(-1)

  return yield* new ServerUnavailable({
    socket: layout.socket,
    message: tagged ? `${tagged[1]}: ${tagged[2]}` : `vibestd did not come up; see ${layout.log}`,
  })
})

export const withVibest = <A, E, R>(
  claim: Claim,
  f: (client: VibestClient) => Effect.Effect<A, E, R>,
  options?: { readonly start?: boolean },
) =>
  Effect.gen(function* () {
    const layout = yield* Layout
    const up = yield* pinged(layout.socket)

    if (Option.isNone(up)) {
      if (options?.start === false)
        return yield* new ServerUnavailable({
          socket: layout.socket,
          message: `vibestd is unreachable on ${layout.socket} (not running, or this process may not connect to its socket); check it with vibest server status, or start it with vibest server start`,
        })
      yield* startServer
    }

    const reached = Option.isSome(up) ? up.value : Option.getOrUndefined(yield* pinged(layout.socket))

    if (reached === undefined)
      return yield* new ServerUnavailable({
        socket: layout.socket,
        message: `vibestd did not answer Ping on ${layout.socket}`,
      })

    return yield* withHeaders(f(reached.client), yield* claimHeaders(claim))
  }).pipe(Effect.scoped)
