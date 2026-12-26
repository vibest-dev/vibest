import { SessionEvent } from "@vibest/schema/session-event"
import { Clock, Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Bus } from "../bus.ts"
import type { ProcessStart } from "../database/rows.ts"
import { HANDOFF_REQUEST, queueInbox } from "../inbox/sql.ts"
import type { SessionLive } from "./live.ts"
import { openExecution, type sessionSql } from "./sql.ts"

export type CarrierChoice = Omit<SessionEvent.HandedOff["data"], "sessionId">

export type RootHandoff = {
  readonly text: string
  readonly resume: string | undefined
  readonly atLaunch: boolean
}

export const carrierSql = (
  sql: SqlClient.SqlClient,
  bus: Bus.Interface,
  sessionLive: SessionLive.Interface,
  session: ReturnType<typeof sessionSql>,
) => {
  const { publish } = bus

  const switchCarrier = (id: string, handoff: CarrierChoice, input: string | undefined, interrupted: string) =>
    Effect.gen(function* () {
      const [row] = yield* sql<{ endedAt: number | null; current: number | null }>`SELECT ended_at,
          process_id AS current FROM session WHERE id = ${id}`

      if (row === undefined || row.endedAt !== null) return undefined

      if (handoff.processId !== undefined && !(yield* session.liveCandidate(id, handoff.processId))) return undefined
      const at = yield* Clock.currentTimeMillis
      yield* publish(SessionEvent.HandedOff, { sessionId: id, ...handoff }, { at })
      const execution = handoff.processId === undefined ? undefined : yield* openExecution(sql, id)

      if (execution !== undefined)
        yield* session.finishExecution(id, execution, { outcome: "interrupted", failure: { message: interrupted } }, at)

      if (input !== undefined)
        yield* queueInbox(sql, publish, {
          recipient: id,
          sender: { type: "vibest" },
          text: input,
          request: `${HANDOFF_REQUEST}${at}`,
          at,
        })
      yield* session.returnTaken(id, at)
      yield* bus.afterCommit(sessionLive.forgetProcess(id))

      return { old: row.current }
    })

  const noteEntryChoice = (id: string, start: ProcessStart, at: number) =>
    Effect.gen(function* () {
      const [choice] = yield* sql<{
        harness: string
        provider: string | null
        model: string | null
        runtime: string
      }>`SELECT harness, provider, model, runtime FROM session WHERE id = ${id}`

      if (
        choice === undefined ||
        (choice.harness === start.harness &&
          choice.provider === (start.provider || null) &&
          choice.model === (start.model || null) &&
          choice.runtime === start.runtime)
      )
        return
      yield* publish(
        SessionEvent.HandedOff,
        {
          sessionId: id,
          harness: start.harness,
          ...(start.provider && { provider: start.provider }),
          ...(start.model && { model: start.model }),
          runtime: start.runtime,
          ...(start.routing && { routing: start.routing }),
          actor: { type: "user" },
        },
        { at },
      )
    })

  return { switchCarrier, noteEntryChoice }
}
