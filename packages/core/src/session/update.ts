import { type HarnessId, Session } from "@vibest/schema/session"
import { PROTOCOL } from "@vibest/schema/version"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, Layer, Schedule, Schema } from "effect"

import { App } from "../app.ts"
import { Bus } from "../bus.ts"
import { archived, executionStateOf, exitedAt, pidOf, type SessionRow, terminalOf } from "../database/rows.ts"
import { Harnesses, pulls } from "../harness/registry.ts"
import { InboxStore } from "../inbox/store.ts"
import { Processes } from "../runtime/processes.ts"
import { SessionLocks } from "./locks.ts"
import { SessionStore } from "./store.ts"

export * as Update from "./update.ts"

export interface Outdated {
  readonly sessionId: Session.Id
  readonly agent: string
  readonly harness: HarnessId
  readonly integration: string | null
  readonly working: boolean
  readonly blocked: string | null
}

export const AFTER_WAIT = Duration.seconds(10)

export const CONTINUE =
  "vibest upgrade is done and restarted this agent; do not run it again, continue the interrupted work."

export const continueText = (version: string) => `${CONTINUE} vibest is now ${version}.`

const UPDATE_CLI_EXIT_POLL = Schedule.spaced("500 millis")

type Integration = { readonly version: string; readonly protocol: number }

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const harnesses = yield* Harnesses.Service
  const processes = yield* Processes.Service
  const inboxStore = yield* InboxStore.Service
  const bus = yield* Bus.Service
  const scope = yield* Effect.scope
  const { locked } = yield* SessionLocks.Service
  const version = (yield* App.Service).version

  const current = (integration: Integration | undefined) =>
    integration !== undefined && integration.version === version && integration.protocol === PROTOCOL

  const blockedOf = (row: SessionRow) => {
    const adapter = harnesses.find(row.choice.harness)

    if (adapter === undefined)
      return "no loaded plugin provides its harness; load one, or quit it and start it again yourself"

    if (!pulls(adapter))
      return "its harness has no integration that reports its pid and when it is ready; quit it and start it again yourself"

    if (pidOf(row) === undefined) return "its harness never reported its pid; quit it and start it again yourself"

    return (row.process?.harnessSessionId ?? null) === null
      ? "its conversation id is not known, so a restart would start a new conversation"
      : undefined
  }

  const outdated = Effect.fn("Update.outdated")(function* (includeCurrent: boolean) {
    const rows = yield* sessionStore.listSessions()

    return rows
      .filter(
        (row) =>
          (includeCurrent ||
            (pulls(harnesses.find(row.choice.harness)) && !current(row.process?.integration ?? undefined))) &&
          !archived(row) &&
          exitedAt(row) === null &&
          (row.process?.placedAt ?? null) !== null &&
          terminalOf(row) !== null,
      )
      .map((row): Outdated => ({
        sessionId: row.id,
        agent: row.agent,
        harness: row.choice.harness,
        integration: row.process?.integration?.version ?? null,
        working: executionStateOf(row) === "open",
        blocked: blockedOf(row) ?? null,
      }))
  })

  const stopOld = (id: string) =>
    locked(id)(
      Effect.gen(function* () {
        if (!Schema.is(Session.Id)(id)) return false
        const session = yield* sessionStore.getSession(id)

        if (
          session === undefined ||
          archived(session) ||
          exitedAt(session) !== null ||
          blockedOf(session) !== undefined
        )
          return false
        const pid = pidOf(session)!

        if ((yield* processes.terminate(pid)) === "denied") return false

        return yield* bus
          .transaction(
            Effect.gen(function* () {
              const execution = yield* sessionStore.openExecution(id)

              if (execution !== undefined) yield* sessionStore.closeExecution(id, execution, "interrupted")

              if (!(yield* sessionStore.endProcess(id, "restart", session.process?.id))) return false

              if (yield* sessionStore.isRoot(id))
                yield* inboxStore.sendOnce(id, continueText(version), { type: "vibest" })

              return true
            }),
          )
          .pipe(Effect.orDie)
      }),
    ).pipe(
      Effect.flatMap((stopped) =>
        stopped ? Effect.void : Effect.logWarning("not restarted for the update", { "session.id": id }),
      ),
    )

  const restart = Effect.fn("Update.restart")((ids: ReadonlyArray<string>, after: number | undefined) =>
    Effect.gen(function* () {
      const waited =
        after === undefined
          ? Effect.void
          : processes
              .liveness(after)
              .pipe(
                Effect.repeat({ until: (l) => l !== "alive", schedule: UPDATE_CLI_EXIT_POLL }),
                Effect.timeoutOption(AFTER_WAIT),
              )

      yield* waited.pipe(Effect.andThen(Effect.forEach(new Set(ids), stopOld, { discard: true })), Effect.forkIn(scope))
    }),
  )

  return { outdated, restart }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Update") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [App.node, SessionStore.node, Harnesses.node, Processes.node, SessionLocks.node, InboxStore.node, Bus.node],
})
