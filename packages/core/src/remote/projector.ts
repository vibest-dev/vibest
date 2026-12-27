import { EnvironmentEvent } from "@vibest/schema/environment-event"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { Bus } from "../bus.ts"
import { historicalRegistration } from "../database/migration/environment-history.ts"
import { pinnedOwner } from "../database/rows.ts"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sql = yield* SqlClient.SqlClient

    for (const definition of [EnvironmentEvent.Added, EnvironmentEvent.HistoricalAdded])
      yield* bus.project(definition, ({ data, created }) => {
        const [target, publicKey] =
          data.target.type === "ssh" ? [data.target.destination, null] : [data.target.relay, data.target.publicKey]

        return sql`INSERT INTO environment (name,target,public_key,environment_id,connected_at,created_at)
        VALUES (${data.name},${target},${publicKey},${"environmentId" in data ? data.environmentId : data.machineId},${created},${created})`
      })

    yield* bus.project(
      EnvironmentEvent.GuestAdded,
      ({ data, created }) => sql`INSERT INTO guest (id, kind, environment_id, public_key, name, created_at)
        VALUES (${data.environmentId}, 'environment', ${data.environmentId}, ${data.publicKey}, ${data.name}, ${created})
        ON CONFLICT (id) DO UPDATE SET name = excluded.name`,
    )
    yield* bus.project(
      EnvironmentEvent.GuestRemoved,
      ({ data }) => sql`DELETE FROM guest WHERE id=${data.environmentId}`,
    )
    yield* bus.project(
      EnvironmentEvent.PhoneAdded,
      ({ data, created }) => sql`INSERT INTO guest (id, kind, public_key, name, created_at, used_at)
        VALUES (${data.phoneId}, 'phone', ${data.publicKey}, ${data.name}, ${created}, ${created})
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, used_at = excluded.used_at`,
    )
    yield* bus.project(
      EnvironmentEvent.PhoneUsed,
      ({ data, created }) => sql`UPDATE guest SET used_at=${created} WHERE id=${data.phoneId}`,
    )
    yield* bus.project(EnvironmentEvent.PhoneRemoved, ({ data }) => sql`DELETE FROM guest WHERE id=${data.phoneId}`)

    yield* bus.project(
      EnvironmentEvent.Connected,
      ({ data, created }) =>
        sql`UPDATE environment SET connected_at=${created} WHERE environment_id=${data.environmentId}`,
    )
    yield* bus.project(
      EnvironmentEvent.Removed,
      ({ data }) => sql`DELETE FROM environment WHERE environment_id=${data.environmentId}`,
    )

    yield* bus.project(
      EnvironmentEvent.HistoricalConnected,
      ({ id, data, created }) => sql`UPDATE environment SET connected_at=${created}
      WHERE environment_id=${historicalRegistration(sql, id, data.name)} AND name=${data.name}`,
    )
    yield* bus.project(
      EnvironmentEvent.HistoricalRemoved,
      ({ id, data }) => sql`DELETE FROM environment
      WHERE environment_id=${historicalRegistration(sql, id, data.name)} AND name=${data.name}`,
    )

    for (const definition of [EnvironmentEvent.RemoteSeen, EnvironmentEvent.HistoricalRemoteSeen])
      yield* bus.project(
        definition,
        ({ data, created }) => sql`INSERT INTO remote (id, name, connected_at, calls_me)
        VALUES (${"environmentId" in data ? data.environmentId : data.machineId}, ${data.name}, ${created}, ${data.callsMe ?? ""})
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, connected_at = excluded.connected_at, calls_me = excluded.calls_me`,
      )

    for (const definition of [EnvironmentEvent.OutboxQueued, EnvironmentEvent.HistoricalOutboxQueued])
      yield* bus.project(definition, ({ data, created, durable }) =>
        Effect.gen(function* () {
          if (
            "environmentId" in data &&
            data.actor !== undefined &&
            (data.actor.sessionId !== data.sessionId || data.actor.environmentId !== (yield* pinnedOwner(sql)))
          )
            return yield* Effect.die(new Error("The outbox actor must be the local sender"))
          const requestId = "environmentId" in data ? data.requestId : data.type === "send" ? data.itemId : undefined
          yield* sql`INSERT INTO outbox (id,seq,environment_id,session_id,recipient_session_id,type,text,actor_session_id,actor_agent,
          actor_title,actor_environment_name,execution_id,created_at,request_id)
          VALUES (${data.itemId},${durable.seq},${"environmentId" in data ? data.environmentId : data.machineId},${data.sessionId},${data.recipientSessionId ?? null},
          ${data.type ?? "notice"},${data.text},${data.actor?.sessionId ?? null},${data.actor?.agent ?? null},${data.actor?.title ?? null},
          ${data.actor !== undefined && "machine" in data.actor ? data.actor.machine : null},${data.executionId ?? null},${created},${requestId ?? null})`
        }),
      )

    for (const definition of [EnvironmentEvent.OutboxAcked, EnvironmentEvent.HistoricalOutboxAcked])
      yield* bus.project(
        definition,
        ({ data, created }) => sql`UPDATE outbox SET acked_at=${created}
          WHERE environment_id=${"environmentId" in data ? data.environmentId : data.machineId} AND acked_at IS NULL AND ${sql.in("id", data.itemIds)}`,
      )
  }),
)
