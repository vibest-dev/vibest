import { assert, describe, it } from "@effect/vitest"
import { equalToReplay } from "@vibest/core/bus"
import { open } from "@vibest/core/database/migration"
import { databaseWithBusAndSql } from "@vibest/core/fakes/db"
import { installReleased } from "@vibest/core/fakes/released-schemas"
import { memorySqlite, memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Projectors } from "@vibest/core/reactor"
import { RemoteStore } from "@vibest/core/remote/store"
import { Environment } from "@vibest/schema/environment"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const L = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const D = Environment.Id.make("bbbbbbbb-bbbb-4bbb-9bbb-bbbbbbbbbbbb")

const PUSH = {
  type: "apns" as const,
  token: "a3f90123456789abcdef0123456789abcdef0123456789abcdef0123456789ab",
  publicKey: "Qw9LmFlmUUWmsbonQCRIe9ZvA6LdV313U8aNfX0AwAw=",
}

const memory = () => databaseWithBusAndSql(memorySqlOnly)

const replay = (sql: SqlClient.SqlClient) =>
  equalToReplay(sql).pipe(Effect.provide(Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))))

describe("device push registration", () => {
  it.effect("migrates existing devices with null push columns", () =>
    Effect.gen(function* () {
      const sql = yield* installReleased("0.0.12", L)
      yield* sql`INSERT INTO device (id, public_key, name, created_at, used_at) VALUES (${D}, 'pk', 'Phone', 1, 2)`
      yield* open(L)
      assert.deepStrictEqual(
        (yield* sql<{ name: string }>`SELECT name FROM pragma_table_info('device') ORDER BY cid`).map(
          ({ name }) => name,
        ),
        ["id", "public_key", "name", "created_at", "used_at", "push_token", "push_public_key"],
      )
      assert.deepStrictEqual(
        yield* sql`SELECT id, public_key, name, created_at, used_at, push_token, push_public_key FROM device`,
        [{ id: D, publicKey: "pk", name: "Phone", createdAt: 1, usedAt: 2, pushToken: null, pushPublicKey: null }],
      )
    }).pipe(Effect.provide(memorySqlite)),
  )

  it.effect("sets and removes push credentials, writes no duplicate facts, and replays identically", () =>
    Effect.gen(function* () {
      const remote = yield* RemoteStore.Service
      const sql = yield* SqlClient.SqlClient

      const deviceId = (yield* remote.addDevice({ publicKey: "iroh-pk", name: "Phone" }))!

      const events = () =>
        sql<{ type: string }>`SELECT type FROM event WHERE aggregate_id = ${deviceId} ORDER BY seq`.pipe(
          Effect.map((rows) => rows.map(({ type }) => type)),
        )

      assert.isUndefined(yield* remote.setDevicePush(D, PUSH))
      assert.isUndefined(yield* remote.removeDevicePush(D))

      assert.strictEqual((yield* remote.setDevicePush(deviceId, PUSH))?.name, "Phone")
      assert.deepStrictEqual(
        (yield* remote.devices).map(({ pushToken, pushPublicKey }) => ({ pushToken, pushPublicKey })),
        [{ pushToken: PUSH.token, pushPublicKey: PUSH.publicKey }],
      )
      assert.deepStrictEqual(yield* events(), ["device.added.1", "device.push.set.1"])

      assert.strictEqual((yield* remote.setDevicePush(deviceId, PUSH))?.name, "Phone")
      assert.deepStrictEqual(yield* events(), ["device.added.1", "device.push.set.1"])

      const rotated = { ...PUSH, token: "ff00112233445566778899aabbccddeeff00112233445566778899aabbccddee" }
      assert.strictEqual((yield* remote.setDevicePush(deviceId, rotated))?.name, "Phone")
      assert.deepStrictEqual(yield* events(), ["device.added.1", "device.push.set.1", "device.push.set.1"])
      assert.strictEqual((yield* remote.devices)[0]?.pushToken, rotated.token)
      assert.isUndefined(yield* replay(sql))

      assert.strictEqual((yield* remote.removeDevicePush(deviceId))?.name, "Phone")
      assert.deepStrictEqual(
        (yield* remote.devices).map(({ pushToken, pushPublicKey }) => ({ pushToken, pushPublicKey })),
        [{ pushToken: null, pushPublicKey: null }],
      )
      assert.deepStrictEqual(yield* events(), [
        "device.added.1",
        "device.push.set.1",
        "device.push.set.1",
        "device.push.removed.1",
      ])

      assert.strictEqual((yield* remote.removeDevicePush(deviceId))?.name, "Phone")
      assert.deepStrictEqual(yield* events(), [
        "device.added.1",
        "device.push.set.1",
        "device.push.set.1",
        "device.push.removed.1",
      ])

      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )
})
