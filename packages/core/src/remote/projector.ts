import { EnvironmentEvent } from "@vibest/schema/environment-event"
import { Effect, Layer } from "effect"
import { SqlClient, type Statement } from "effect/sql"

import { Bus } from "../bus.ts"
import { historicalRegistration } from "../database/migration/environment-history.ts"
import { pinnedOwner } from "../database/rows.ts"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sql = yield* SqlClient.SqlClient

    const ownNameUnlessAdded = sql`CASE WHEN coalesce(ssh, relay) IS NULL THEN excluded.name ELSE name END`

    const forgetEmpty = sql`DELETE FROM environment WHERE coalesce(ssh, relay, admitted_at, calls_me) IS NULL`

    const removeRoute = (which: Statement.Fragment) =>
      sql`UPDATE environment SET ssh = NULL, relay = NULL, public_key = iif(admitted_at IS NULL, NULL, public_key)
        WHERE ${which}`.pipe(Effect.andThen(forgetEmpty))

    for (const definition of [EnvironmentEvent.Added, EnvironmentEvent.HistoricalAdded])
      yield* bus.project(definition, ({ data }) => {
        const [ssh, relay, publicKey] =
          data.target.type === "ssh"
            ? [data.target.destination, null, null]
            : [null, data.target.relay, data.target.publicKey]

        return sql`INSERT INTO environment (environment_id, name, public_key, ssh, relay)
          VALUES (${"environmentId" in data ? data.environmentId : data.machineId}, ${data.name}, ${publicKey}, ${ssh}, ${relay})
          ON CONFLICT (environment_id) DO UPDATE SET name = excluded.name, ssh = excluded.ssh, relay = excluded.relay,
            public_key = coalesce(excluded.public_key, public_key)`
      })

    yield* bus.project(
      EnvironmentEvent.GuestAdded,
      ({ data, created }) => sql`INSERT INTO environment (environment_id, name, public_key, admitted_at)
        VALUES (${data.environmentId}, ${data.name}, ${data.publicKey}, ${created})
        ON CONFLICT (environment_id) DO UPDATE SET name = ${ownNameUnlessAdded}, public_key = excluded.public_key,
          admitted_at = coalesce(admitted_at, excluded.admitted_at)`,
    )
    yield* bus.project(EnvironmentEvent.GuestRemoved, ({ data }) =>
      sql`UPDATE environment SET admitted_at = NULL, public_key = iif(relay IS NULL, NULL, public_key)
        WHERE environment_id = ${data.environmentId}`.pipe(Effect.andThen(forgetEmpty)),
    )
    yield* bus.project(
      EnvironmentEvent.DeviceAdded,
      ({ data, created }) => sql`INSERT INTO device (id, public_key, name, created_at, used_at)
        VALUES (${data.deviceId}, ${data.publicKey}, ${data.name}, ${created}, ${created})
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, used_at = excluded.used_at`,
    )
    yield* bus.project(
      EnvironmentEvent.DeviceUsed,
      ({ data, created }) => sql`UPDATE device SET used_at=${created} WHERE id=${data.deviceId}`,
    )
    yield* bus.project(EnvironmentEvent.DeviceRemoved, ({ data }) => sql`DELETE FROM device WHERE id=${data.deviceId}`)
    yield* bus.project(
      EnvironmentEvent.DevicePushSet,
      ({ data }) =>
        sql`UPDATE device SET push_token = ${data.token}, push_public_key = ${data.publicKey} WHERE id = ${data.deviceId}`,
    )
    yield* bus.project(
      EnvironmentEvent.DevicePushRemoved,
      ({ data }) => sql`UPDATE device SET push_token = NULL, push_public_key = NULL WHERE id = ${data.deviceId}`,
    )

    for (const definition of [EnvironmentEvent.Connected, EnvironmentEvent.HistoricalConnected])
      yield* bus.project(definition, () => Effect.void)

    yield* bus.project(EnvironmentEvent.Removed, ({ data }) => removeRoute(sql`environment_id = ${data.environmentId}`))

    yield* bus.project(EnvironmentEvent.HistoricalRemoved, ({ id, data }) =>
      removeRoute(sql`environment_id = ${historicalRegistration(sql, id, data.name)} AND name = ${data.name}`),
    )

    for (const definition of [EnvironmentEvent.RemoteSeen, EnvironmentEvent.HistoricalRemoteSeen])
      yield* bus.project(
        definition,
        ({ data }) => sql`INSERT INTO environment (environment_id, name, calls_me)
          VALUES (${"environmentId" in data ? data.environmentId : data.machineId}, ${data.name}, ${data.callsMe ?? ""})
          ON CONFLICT (environment_id) DO UPDATE SET name = ${ownNameUnlessAdded}, calls_me = excluded.calls_me`,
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
