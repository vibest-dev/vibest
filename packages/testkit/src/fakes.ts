import net from "node:net"

import { readPing, withHeaders as withRequestHeaders } from "@vibest/client/client"
import { App } from "@vibest/core/app"
import { rootPending, projectOf, tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import {
  AGY,
  CLAUDE,
  GROK,
  HARNESSES,
  PI,
  harnessesLayer,
  runtimesLayer,
  subscriptionsLayer,
} from "@vibest/core/fakes/harnesses"
import { Processes } from "@vibest/core/runtime/processes"
import { Secret } from "@vibest/core/secret/secret"
import { SessionStore } from "@vibest/core/session/store"
import * as Platform from "@vibest/platform-bun/bun"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { SessionId } from "@vibest/schema/id"
import { Identifier } from "@vibest/schema/identifier"
import { Layout } from "@vibest/schema/layout"
import { Server } from "@vibest/schema/server"
import { readServerInfo } from "@vibest/server/serve"
import { UpdateCheck } from "@vibest/server/update-check"
import { Effect, FileSystem, Layer, Option, Predicate, Schedule, type Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { commandOf, note } from "../../../tools/reap.ts"
import { agentsLayer } from "./agents.ts"

export const VERSION = "0.0.0-local"

export const newSessionId = () => `ses_${Identifier.make().descending()}`

export {
  agentsLayer,
  AGY,
  CLAUDE,
  GROK,
  FakeGit,
  FakeProcesses,
  FakeRuntime,
  HARNESSES,
  PI,
  harnessesLayer,
  rootPending,
  projectOf,
  runtimesLayer,
  subscriptionsLayer,
  tempDirectory,
}

export const TEST_HERDR = "herdr"

const RUNTIME_DEFAULT_ENDPOINTS = new Set(["session.run", "session.launch", "session.claim"])

export const authed = <C extends object>(client: C, headers: Record<string, string>): C => {
  const wrapped = { ...client }

  for (const [groupName, group] of Object.entries(client)) {
    if (!Predicate.isObject(group)) continue
    const wrappedGroup = { ...group }

    for (const [method, call] of Object.entries(group)) {
      if (!Predicate.isFunction(call)) continue

      Object.assign(wrappedGroup, {
        [method]: (input?: { readonly payload?: Schema.JsonObject }) => {
          const next =
            input?.payload !== undefined &&
            Predicate.isObject(input.payload) &&
            !("runtime" in input.payload) &&
            RUNTIME_DEFAULT_ENDPOINTS.has(method)
              ? { ...input, payload: { ...input.payload, runtime: TEST_HERDR } }
              : input

          const result = call.call(group, next)

          return Effect.isEffect(result) ? withRequestHeaders(result, headers) : result
        },
      })
    }

    Object.assign(wrapped, { [groupName]: wrappedGroup })
  }

  return wrapped
}

export const savedSession = (sessionId: string) =>
  Effect.gen(function* () {
    const sessionStore = yield* SessionStore.Service
    const row = yield* sessionStore.getSession(SessionId.make(sessionId))

    return row?.process?.harnessSessionId ?? null
  })

const STDIN_FROM_FILE = 'f=$1; shift; exec "$@" <"$f"'

export const withStdin = (input: string, command: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const file = `${yield* tempDirectory("vibest-stdin-")}/stdin`
    yield* fs.writeFileString(file, input).pipe(Effect.orDie)

    return ["-c", STDIN_FROM_FILE, "sh", file, command, ...args] as const
  })

export const PATH_WITHOUT_HARNESS_CLIS = "/usr/bin:/bin"

const mainTs = `${import.meta.dirname}/../../cli/src/main.ts`
const vibestBin = `${import.meta.dirname}/../../cli/dist/vibest`

export const noteRecorded = (serverInfo: string) =>
  Effect.gen(function* () {
    const running = Option.getOrUndefined(yield* readServerInfo(serverInfo))

    if (!running) return
    const live = commandOf(running.pid).trim()
    const recorded = running.command ?? []

    if (recorded.length === 0 || !recorded.every((part) => live.includes(part))) return
    const marker = recorded.join(" ")

    if (/[\t\n]/.test(marker)) return
    note(running.pid, marker)
  }).pipe(Effect.ignore)

const run = (
  cwd: string,
  env: Record<string, string>,
  program: string,
  args: ReadonlyArray<string>,
  stdin: string,
  vibestd: boolean,
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const command = yield* withStdin(stdin, program, args)

    const handle = yield* spawner.spawn(
      ChildProcess.make("sh", command, {
        cwd,
        env: {
          PATH: PATH_WITHOUT_HARNESS_CLIS,
          ...(process.env.VIBEST_REAP_FILE !== undefined && { VIBEST_REAP_FILE: process.env.VIBEST_REAP_FILE }),
          ...(process.env.BUN_OPTIONS !== undefined && { BUN_OPTIONS: process.env.BUN_OPTIONS }),
          ...env,
        },
        extendEnv: false,
        stdin: "ignore",
      }),
    )

    if (vibestd) note(Number(handle.pid), mainTs)
    const text = (s: Stream.Stream<Uint8Array, unknown>) => Stream.mkString(Stream.decodeText(s))

    const [stdout, stderr, code] = yield* Effect.all([text(handle.stdout), text(handle.stderr), handle.exitCode], {
      concurrency: 3,
    })

    if (env.VIBEST_HOME !== undefined) yield* noteRecorded(`${env.VIBEST_HOME}/vibestd.json`)

    return { stdout, stderr, code }
  }).pipe(Effect.scoped, Effect.orDie)

export const runVibest = (cwd: string, env: Record<string, string>, args: ReadonlyArray<string>, stdin = "") =>
  Effect.gen(function* () {
    if (!(yield* (yield* FileSystem.FileSystem).exists(vibestBin).pipe(Effect.orDie)))
      return yield* Effect.die(
        new Error(
          `${vibestBin} is not built: run the test through turbo (pnpm turbo run test --filter=@vibest/cli), which builds it first`,
        ),
      )

    return yield* run(cwd, env, vibestBin, args, stdin, false)
  })

export const runVibestd = (cwd: string, env: Record<string, string>) =>
  run(cwd, env, process.execPath, [mainTs], "", true)

export const inertSecret = Secret.Service.of({
  list: Effect.die("unused"),
  set: () => Effect.die("unused"),
  remove: () => Effect.die("unused"),
  known: Effect.die("unused"),
  redact: (text) => text,
  redactJson: (text) => text,
  resolve: Effect.succeed,
  read: () => Effect.die("unused"),
  write: () => Effect.die("unused"),
})

export const processesOn = (platform: Processes.ProcessPlatform["Service"]) =>
  Processes.layer.pipe(Layer.provide(Layer.succeed(Processes.ProcessPlatform, platform)))

export {
  makeRepository,
  restartSessions,
  PluginHost,
  callerPlugin,
  type PluginEntry,
  type TestServices,
} from "./session.ts"

import { sessionFrom, type TestOptions } from "./session.ts"

export type { TestOptions }

export {
  GaveUp,
  EXECUTIONS,
  eventsOf,
  processEnds,
  replyText,
  settled,
  systemPromptFile,
  until,
  untilVirtual,
  writeEnd,
  yieldToIo,
} from "@vibest/core/fakes/observe"

export const pingOf = (socket: string) =>
  readPing(socket).pipe(
    Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("250 millis") }),
    Effect.map(Option.getOrThrow),
    Effect.timeoutOrElse({
      duration: "40 seconds",
      orElse: () => Effect.die(new Error(`no Ping answer on ${socket}`)),
    }),
  )

export const recordedInfo = (serverInfo: string, instance: string | undefined) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 200; attempt++) {
      const info = yield* readServerInfo(serverInfo)

      if (Option.isSome(info) && info.value.instance === instance) return info.value
      yield* Effect.sleep("50 millis")
    }

    return yield* Effect.die(new Error(`${serverInfo} never recorded vibestd ${instance}`))
  })

const endServerPid = async (pid: number) => {
  try {
    process.kill(pid, "SIGTERM")
  } catch (e) {
    if (!(e instanceof Error) || !("code" in e) || e.code !== "ESRCH") throw e

    return
  }

  for (const deadline = Date.now() + 2_000; Platform.liveness(pid) !== "exited" && Date.now() < deadline;)
    await new Promise((resolve) => setTimeout(resolve, 50))

  if (Platform.liveness(pid) === "exited") return

  try {
    process.kill(pid, "SIGKILL")
  } catch (e) {
    if (!(e instanceof Error) || !("code" in e) || e.code !== "ESRCH") throw e
  }
}

const ours = (pid: number, recorded: ReadonlyArray<string> | undefined) => {
  const live = commandOf(pid)

  if (recorded !== undefined && recorded.length > 0 && recorded.every((part) => live.includes(part))) return true

  return live.includes(mainTs)
}

export const stopRecorded = (serverInfo: string) =>
  Effect.gen(function* () {
    yield* noteRecorded(serverInfo)
    const running = Option.getOrUndefined(yield* readServerInfo(serverInfo))

    if (!running || !ours(running.pid, running.command)) return
    yield* Effect.promise(() => endServerPid(running.pid))
  }).pipe(Effect.ignore)

export type Line = Schema.JsonObject

export interface Wire {
  readonly send: (message: Line) => Effect.Effect<void>
  readonly recv: Effect.Effect<Line>
  readonly lines: Array<Line>
}

export const wire = Effect.gen(function* () {
  const layout = yield* Layout
  const lines: Array<Line> = []
  const received: Array<Line> = []
  const waiting: Array<(line: Line) => void> = []

  const conn = yield* Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<net.Socket>((resolve, reject) => {
          const socket = net.createConnection(layout.socket)
          let buffer = ""
          socket.setEncoding("utf8")
          socket.on("data", (chunk: string) => {
            buffer += chunk

            for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
              const text = buffer.slice(0, end)
              buffer = buffer.slice(end + 1)

              if (text === "") continue
              const line = JSON.parse(text) as Line
              const waiter = waiting.shift()

              if (waiter) waiter(line)
              else received.push(line)
            }
          })
          socket.once("connect", () => resolve(socket))
          socket.once("error", reject)
        }),
    ),
    (socket) => Effect.sync(() => socket.destroy()),
  )

  return {
    lines,
    send: (message) =>
      Effect.sync(() => {
        lines.push(message)
        conn.write(`${JSON.stringify(message)}\n`)
      }),
    recv: Effect.promise(
      () => new Promise<Line>((resolve) => (received.length > 0 ? resolve(received.shift()!) : waiting.push(resolve))),
    ).pipe(
      Effect.timeout("10 seconds"),
      Effect.orDie,
      Effect.tap((line) => Effect.sync(() => lines.push(line))),
    ),
  } satisfies Wire
})

export const hostReplacements = [
  App.node.replace(Layer.succeed(App.Service, { version: VERSION })),
  UpdateCheck.node.replace(Layer.succeed(UpdateCheck.Service, Effect.succeed(Server.NOT_CHECKED))),
]

export const testLayer = (options: TestOptions = {}) => sessionFrom({ version: VERSION, ...options })

export const writeCodeFile = Effect.fn("writeCodeFile")(function* (
  projectId: string,
  sessionId: string | undefined,
  codeFile: string,
  code: string,
) {
  const folder = (yield* Layout).codemodeFolder(projectId, sessionId)
  const fs = yield* FileSystem.FileSystem
  yield* fs.makeDirectory(folder, { recursive: true })
  yield* fs.writeFileString(`${folder}/${codeFile}`, code)
})
