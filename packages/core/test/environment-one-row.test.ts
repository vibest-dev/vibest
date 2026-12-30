import { assert, describe, it } from "@effect/vitest"
import { equalToReplay } from "@vibest/core/bus"
import { databaseWithBusAndSql } from "@vibest/core/fakes/db"
import { memorySqlite, memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Projectors } from "@vibest/core/reactor"
import { RemoteStore } from "@vibest/core/remote/store"
import { Environment } from "@vibest/schema/environment"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const MINI = Environment.Id.make("bbbbbbbb-bbbb-4bbb-9bbb-bbbbbbbbbbbb")
const SERVER = Environment.Id.make("cccccccc-cccc-4ccc-accc-cccccccccccc")
const NAME = Environment.Name.make("mini")
const OWN_NAME = "Mac-mini-3"
const KEY = "key-mini"
const target = { type: "iroh" as const, publicKey: KEY, relay: "https://relay.example/" }
const admit = { environmentId: MINI, publicKey: KEY, name: OWN_NAME }
const hello = { id: MINI, name: OWN_NAME, callsMe: "macbook" }

const memory = () => databaseWithBusAndSql(memorySqlOnly)

const replay = (sql: SqlClient.SqlClient) =>
  equalToReplay(sql).pipe(Effect.provide(Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))))

const guestNames = (remote: RemoteStore.Interface) => Effect.map(remote.guests, (rows) => rows.map(({ name }) => name))

describe("another environment", () => {
  it.effect("has one row, and the name given here also as a guest; without one, the name it calls itself", () =>
    Effect.gen(function* () {
      const remote = yield* RemoteStore.Service
      const sql = yield* SqlClient.SqlClient
      yield* remote.addGuest(admit)
      yield* remote.noteRemote(hello)
      assert.deepStrictEqual(yield* guestNames(remote), [OWN_NAME])
      yield* remote.addEnvironment({ environmentId: MINI, name: NAME, target })
      yield* remote.noteRemote({ ...hello, name: "Mac-mini-4" })
      assert.deepStrictEqual(yield* guestNames(remote), [NAME])
      assert.deepStrictEqual(yield* remote.environments, [{ environmentId: MINI, name: NAME, address: target }])
      assert.lengthOf(yield* sql`SELECT * FROM environment`, 1)
      yield* remote.removeEnvironment(MINI)
      yield* remote.noteRemote({ ...hello, name: "Mac-mini-4" })
      assert.deepStrictEqual(yield* guestNames(remote), ["Mac-mini-4"])
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("remove ends only the way there and revoke only the way in; the key stays until both have ended", () =>
    Effect.gen(function* () {
      const remote = yield* RemoteStore.Service
      const sql = yield* SqlClient.SqlClient
      const otherKey = { environmentId: MINI, publicKey: "other" }
      yield* remote.addEnvironment({ environmentId: MINI, name: NAME, target })
      yield* remote.addGuest(admit)
      yield* remote.noteRemote(hello)
      yield* remote.removeGuest(MINI)
      assert.deepStrictEqual(yield* remote.guests, [])
      assert.deepStrictEqual((yield* remote.environment(MINI))?.address, target)
      assert.isFalse(yield* remote.keyFits(otherKey))
      yield* remote.addGuest(admit)
      yield* remote.removeEnvironment(MINI)
      assert.deepStrictEqual(yield* remote.environments, [])
      assert.lengthOf(yield* remote.guests, 1)
      assert.isFalse(yield* remote.keyFits(otherKey))
      yield* remote.removeGuest(MINI)
      assert.isTrue(yield* remote.keyFits(otherKey))
      assert.isTrue(yield* remote.remoteKnown(MINI), "messages may still wait for one that has connected here")
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("one reached over SSH keeps its address when a code lets it in, and leaves no row when removed", () =>
    Effect.gen(function* () {
      const remote = yield* RemoteStore.Service
      const sql = yield* SqlClient.SqlClient
      const ssh = { type: "ssh" as const, destination: "me@server" }
      const name = Environment.Name.make("server")
      yield* remote.addEnvironment({ environmentId: SERVER, name, target: ssh })
      yield* remote.addGuest({ environmentId: SERVER, publicKey: "key-server", name: "srv-01" })
      assert.deepStrictEqual(yield* remote.environments, [{ environmentId: SERVER, name, address: ssh }])
      assert.isFalse(yield* remote.remoteKnown(SERVER))
      yield* remote.removeGuest(SERVER)
      yield* remote.removeEnvironment(SERVER)
      assert.deepStrictEqual(yield* sql`SELECT * FROM environment`, [])
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("a key belongs to either a linked environment or a device, never both", () =>
    Effect.gen(function* () {
      const remote = yield* RemoteStore.Service
      const sql = yield* SqlClient.SqlClient
      yield* remote.addGuest(admit)
      assert.isUndefined(yield* remote.addDevice({ publicKey: KEY, name: "Phone" }))
      assert.deepStrictEqual(yield* remote.devices, [])

      yield* remote.removeGuest(MINI)
      const deviceId = yield* remote.addDevice({ publicKey: KEY, name: "Phone" })
      assert.isDefined(deviceId)
      assert.isFalse(yield* remote.keyFits(admit))
      assert.isFalse(yield* remote.addGuest(admit))
      assert.isUndefined(yield* remote.addEnvironment({ environmentId: MINI, name: NAME, target }))
      assert.strictEqual(yield* remote.addDevice({ publicKey: KEY, name: "Work Phone" }), deviceId)
      assert.deepStrictEqual(
        (yield* remote.devices).map(({ id, name }) => ({ id, name })),
        [{ id: deviceId, name: "Work Phone" }],
      )

      yield* remote.removeDevice(deviceId!)
      assert.isTrue(yield* remote.keyFits(admit))
      assert.isTrue(yield* remote.addGuest(admit))
      assert.isUndefined(yield* replay(sql))
    }).pipe(Effect.provide(memory())),
  )
})
