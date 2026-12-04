import { randomId } from "@vibest/schema/id"
import { SessionEvent } from "@vibest/schema/session-event"
import { Clock, Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Bus } from "../bus.ts"
import type { ProcessStart } from "../database/rows.ts"
import { HANDOFF_REQUEST, queueInbox } from "../inbox/sql.ts"
import type { SessionLive } from "./live.ts"
import { noticeEnvelope } from "./replies.ts"
import { openExecution, type sessionSql } from "./sql.ts"

export type CarrierChoice = Omit<SessionEvent.Handoff["data"], "sessionId">

export interface HandoffText {
  readonly text: string
  readonly transfer?: string | undefined
}

export const carrierSql = (
  sql: SqlClient.SqlClient,
  bus: Bus.Interface,
  sessionLive: SessionLive.Interface,
  session: ReturnType<typeof sessionSql>,
) => {
  const { publish } = bus

  const switchCarrier = (
    id: string,
    handoff: CarrierChoice,
    input: HandoffText | undefined,
    interrupted: string,
    directory?: string,
  ) =>
    Effect.gen(function* () {
      const [row] = yield* sql<{ endedAt: number | null; current: number | null }>`SELECT ended_at,
          process_id AS current FROM session WHERE id = ${id}`

      if (row === undefined || row.endedAt !== null) return undefined

      if (handoff.process !== undefined && !(yield* session.liveCandidate(id, handoff.process))) return undefined
      const at = yield* Clock.currentTimeMillis
      yield* publish(SessionEvent.Handoff, { sessionId: id, ...handoff }, { at })

      if (directory !== undefined) yield* publish(SessionEvent.DirectoryChanged, { sessionId: id, directory }, { at })
      const execution = handoff.process === undefined ? undefined : yield* openExecution(sql, id)

      if (execution !== undefined)
        yield* session.finishExecution(id, execution, { outcome: "interrupted", failure: { message: interrupted } }, at)

      const queued =
        input === undefined
          ? undefined
          : yield* queueInbox(sql, publish, {
              recipient: id,
              sender: { type: "vibest" },
              content: noticeEnvelope(input.text),
              request: `${HANDOFF_REQUEST}${randomId()}`,
              transfer: input.transfer,
              at,
            })

      yield* bus.afterCommit(() => Effect.runSync(sessionLive.forgetProcess(id)))

      return { old: row.current, input: queued }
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
        SessionEvent.Handoff,
        {
          sessionId: id,
          harness: start.harness,
          ...(start.provider && { provider: start.provider }),
          ...(start.model && { model: start.model }),
          runtime: start.runtime,
          machine: "",
          ...(start.routing && { routing: start.routing }),
          by: { type: "user" },
        },
        { at },
      )
    })

  return { switchCarrier, noteEntryChoice }
}
