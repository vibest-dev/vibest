import { MachineEvent } from "@vibest/schema/machine-event"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { Bus } from "../bus.ts"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sql = yield* SqlClient.SqlClient
    yield* bus.project(
      MachineEvent.Added,
      (event) =>
        sql`INSERT INTO machine (name, target, machine_id, connected_at, created_at)
          VALUES (${event.data.name}, ${event.data.target.destination}, ${event.data.machineId}, ${event.created}, ${event.created})`,
    )
    yield* bus.project(
      MachineEvent.Connected,
      (event) => sql`UPDATE machine SET connected_at = ${event.created} WHERE name = ${event.data.name}`,
    )
    yield* bus.project(MachineEvent.Removed, (event) => sql`DELETE FROM machine WHERE name = ${event.data.name}`)
    yield* bus.project(
      MachineEvent.RemoteSeen,
      (event) =>
        sql`INSERT INTO remote (id, name, connected_at, calls_me)
          VALUES (${event.data.machineId}, ${event.data.name}, ${event.created}, ${event.data.callsMe ?? ""})
          ON CONFLICT (id) DO UPDATE SET name = excluded.name, connected_at = excluded.connected_at,
            calls_me = excluded.calls_me`,
    )
    yield* bus.project(
      MachineEvent.OutboxQueued,
      (event) =>
        sql`INSERT INTO outbox (id, seq, machine_id, session_id, recipient_session_id, type, text, actor_session_id, actor_agent,
            actor_title, actor_machine, execution_id, created_at)
          VALUES (${event.data.itemId}, ${event.durable.seq}, ${event.data.machineId}, ${event.data.sessionId}, ${event.data.recipientSessionId ?? null},
            ${event.data.type ?? "notice"}, ${event.data.text}, ${event.data.actor?.sessionId ?? null},
            ${event.data.actor?.agent ?? null}, ${event.data.actor?.title ?? null}, ${event.data.actor?.machine ?? null},
            ${event.data.executionId ?? null}, ${event.created})`,
    )
    yield* bus.project(
      MachineEvent.OutboxAcked,
      (event) =>
        sql`UPDATE outbox SET acked_at = ${event.created}
          WHERE machine_id = ${event.data.machineId} AND acked_at IS NULL AND ${sql.in("id", event.data.itemIds)}`,
    )
  }),
)
