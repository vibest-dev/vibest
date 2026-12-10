import { Herdr } from "@vibest/herdr-sdk"
import { HERDR_CALLER_ENV as CALLER_ENV } from "@vibest/schema/caller-env"
import { Effect, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { SessionList } from "./pool.ts"
import { encodeTarget, type HerdrTerminal, terminalOf } from "./terminal-runtime.ts"

export { CALLER_ENV }

export const targetFrom = (env: Readonly<Record<string, string | undefined>>, named?: string): string | undefined => {
  if (named !== undefined) return encodeTarget({ session: named })
  const socketPath = env.HERDR_SOCKET_PATH

  if (socketPath === undefined || socketPath === "") return undefined

  return encodeTarget({ socketPath })
}

const decodeSessionList = Schema.decodeUnknownEffect(SessionList)

export const terminalFrom = (env: Readonly<Record<string, string | undefined>>) =>
  Effect.gen(function* () {
    const paneId = env.HERDR_PANE_ID
    const socketPath = env.HERDR_SOCKET_PATH

    if (paneId === undefined || paneId === "" || socketPath === undefined || socketPath === "") return undefined
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const out = yield* spawner.string(ChildProcess.make("herdr", ["session", "list", "--json"]))
    const list = yield* decodeSessionList(out)
    const session = list.sessions.find((s) => s.socket_path === socketPath)

    return session === undefined ? undefined : (terminalOf(session.name, paneId) satisfies HerdrTerminal)
  })

export const readyFrom = (env: Readonly<Record<string, string | undefined>>) =>
  Effect.gen(function* () {
    const socket = env.HERDR_SOCKET_PATH
    const pane = env.HERDR_PANE_ID

    if (socket === undefined || socket === "" || pane === undefined || pane === "") return false
    const client = yield* Herdr.make(socket)
    yield* Herdr.verifyProtocol(client)

    return true
  })
