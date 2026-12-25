import type { Device } from "@vibest/schema/device"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer } from "effect"

import { Database } from "../database/database.ts"

export * as DeviceStore from "./store.ts"

export type Setting = "tailscale_https_port" | "tailscale_target"

const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service

  return {
    insert: Effect.fn("DeviceStore.insert")(function* (
      device: Pick<Device.Info, "deviceId" | "name"> & { readonly tokenHash: string },
    ) {
      const now = yield* Clock.currentTimeMillis
      yield* sql`INSERT INTO device (id, name, token_hash, created_at, used_at)
        VALUES (${device.deviceId}, ${device.name}, ${device.tokenHash}, ${now}, ${now})`.pipe(Effect.orDie)
    }),

    byTokenHash: Effect.fn("DeviceStore.byTokenHash")((tokenHash: string) =>
      sql<Device.Info>`SELECT id AS device_id, name, created_at, used_at FROM device WHERE token_hash = ${tokenHash}`.pipe(
        Effect.map((rows) => rows[0]),
        Effect.orDie,
      ),
    ),

    list: sql<Device.Info>`SELECT id AS device_id, name, created_at, used_at FROM device ORDER BY used_at DESC, id DESC`.pipe(
      Effect.orDie,
    ),

    used: Effect.fn("DeviceStore.used")(function* (id: Device.ID) {
      yield* sql`UPDATE device SET used_at = ${yield* Clock.currentTimeMillis} WHERE id = ${id}`.pipe(Effect.orDie)
    }),

    remove: Effect.fn("DeviceStore.remove")((id: string) =>
      sql`DELETE FROM device WHERE id = ${id} RETURNING id`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orDie,
      ),
    ),

    removeUnused: Effect.fn("DeviceStore.removeUnused")(function* (since: number) {
      yield* sql`DELETE FROM device WHERE used_at <= ${since}`.pipe(Effect.orDie)
    }),

    setting: Effect.fn("DeviceStore.setting")((key: Setting) =>
      sql<{ value: string }>`SELECT value FROM kv WHERE key = ${key}`.pipe(
        Effect.map((rows) => rows[0]?.value),
        Effect.orDie,
      ),
    ),

    set: Effect.fn("DeviceStore.set")(function* (key: Setting, value: string) {
      yield* sql`INSERT INTO kv (key, value) VALUES (${key}, ${value})
        ON CONFLICT (key) DO UPDATE SET value = excluded.value`.pipe(Effect.orDie)
    }),

    unset: Effect.fn("DeviceStore.unset")(function* (key: Setting) {
      yield* sql`DELETE FROM kv WHERE key = ${key}`.pipe(Effect.orDie)
    }),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/DeviceStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Database.node] })
