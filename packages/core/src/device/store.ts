import type { Device } from "@vibest/schema/device"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer } from "effect"

import { Database } from "../database/database.ts"

export * as DeviceStore from "./store.ts"

const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service

  return {
    signIn: Effect.fn("DeviceStore.signIn")(function* (
      device: Pick<Device.Info, "deviceId" | "name"> & { readonly publicKey: string },
    ) {
      const now = yield* Clock.currentTimeMillis

      const rows = yield* sql<{ id: Device.ID }>`INSERT INTO device (id, name, public_key, created_at, used_at)
        VALUES (${device.deviceId}, ${device.name}, ${device.publicKey}, ${now}, ${now})
        ON CONFLICT (public_key) DO UPDATE SET name = excluded.name, used_at = excluded.used_at
        RETURNING id`.pipe(Effect.orDie)

      return rows[0]!.id
    }),

    byPublicKey: Effect.fn("DeviceStore.byPublicKey")((publicKey: string) =>
      sql<Device.Info>`SELECT id AS device_id, name, created_at, used_at FROM device WHERE public_key = ${publicKey}`.pipe(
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
      sql<{ publicKey: string }>`DELETE FROM device WHERE id = ${id} RETURNING public_key`.pipe(
        Effect.map((rows) => rows[0]?.publicKey),
        Effect.orDie,
      ),
    ),

    removeUnused: Effect.fn("DeviceStore.removeUnused")(function* (since: number) {
      yield* sql`DELETE FROM device WHERE used_at <= ${since}`.pipe(Effect.orDie)
    }),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/DeviceStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Database.node] })
