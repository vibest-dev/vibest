import { assert, describe, it } from "@effect/vitest"
import { Database } from "@vibest/core/database/database"
import { PlatformNode } from "@vibest/core/effect/platform"
import { tempDaemonLayout } from "@vibest/core/fakes/directory"
import { HOST_ID_TIMEOUT, Identity, ioregUuid, loadIdentity, readHostId, shortHostName } from "@vibest/core/identity"
import { Layout } from "@vibest/schema/layout"
import { runVibestd as startVibestd, tempDirectory } from "@vibest/testkit/fakes"
import * as Platform from "@vibest/testkit/platform"
import { LayerNode } from "@vibest/util/layer-node"
import { Duration, Effect, Fiber, FileSystem, Layer, Path, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { TestClock } from "effect/testing"

const runVibestd = startVibestd(require.resolve("@vibest/cli/main"))
const host = (id: string | undefined, name = "mac-mini.local") => ({ name, id: Effect.succeed(id), pid: 4242 })

const IOREG = `+-o J316sAP  <class IOPlatformExpertDevice, id 0x100000213, registered, matched, active, busy 0 (0 ms), retain 39>
    {
      "IOPlatformSerialNumber" = "XYZ"
      "IOPlatformUUID" = "CE07E143-6F61-59EE-8C81-950A88D74A2A"
    }
`

const home = tempDirectory("vibest-identity-").pipe(Effect.flatMap((dir) => Layout.make(dir)))

const openOwner = (layout: Layout["Service"], facts: Identity.HostFacts["Service"]) =>
  Effect.gen(function* () {
    const { sql } = yield* Database.Service
    const [owner] = yield* sql<{ value: string }>`SELECT value FROM kv WHERE key = 'environment_id'`

    return owner?.value
  }).pipe(
    Effect.provide(
      LayerNode.compile(Database.node, {
        replacements: [
          ...Platform.replacements,
          PlatformNode.layout.replace(Layer.succeed(Layout, layout)),
          Identity.hostFactsNode.replace(Layer.succeed(Identity.HostFacts, facts)),
        ],
      }),
    ),
  )

describe("identity.json", () => {
  it.effect("the first start writes a private UUIDv4 identity with a fixed name and leaves no temp file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* home

      const first = yield* loadIdentity(layout, host("HOST-A")).pipe(
        Effect.provideService(
          SecureRandom.SecureRandom,
          SecureRandom.make((size) => new Uint8Array(size)),
        ),
      )

      const id = "00000000-0000-4000-8000-000000000000"
      assert.strictEqual(first.identity.id, id)
      assert.strictEqual(
        yield* fs.readFileString(layout.identity),
        `{"id":"${id}","name":"mac-mini","machine_id":"HOST-A"}\n`,
      )
      assert.strictEqual((yield* fs.stat(layout.identity)).mode & 0o777, 0o600)
      assert.deepStrictEqual(yield* fs.readDirectory(layout.home), ["identity.json"])
      const again = yield* loadIdentity(layout, host("HOST-A", "renamed"))
      assert.deepStrictEqual(again.identity, first.identity)
      assert.isUndefined(again.warning)
    }).pipe(Effect.provide(Platform.services)),
  )

  it.effect("a different host is refused without rotating the identity or creating a database", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* home
      yield* loadIdentity(layout, host("HOST-A"))
      const before = yield* fs.readFileString(layout.identity)
      const refused = yield* Effect.flip(loadIdentity(layout, host("HOST-B", "linux-box")))
      assert.strictEqual(refused._tag, "IdentityUnreadable")
      assert.include(refused.message, "another host")
      assert.strictEqual(yield* fs.readFileString(layout.identity), before)
      assert.isFalse(yield* fs.exists(layout.database))
    }).pipe(Effect.provide(Platform.services)),
  )

  it.effect(
    "an empty file created before identity is safe, but an existing database requires its original identity",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const layout = yield* home
        yield* fs.writeFileString(layout.database, "")
        const owner = yield* openOwner(layout, host("HOST-A"))
        const original = yield* fs.readFileString(layout.identity)
        assert.strictEqual(owner, Schema.decodeUnknownSync(Schema.fromJsonString(Identity.IdentityFile))(original).id)
        yield* fs.remove(layout.identity)
        const before = yield* fs.readFile(layout.database)
        const refused = yield* Effect.flip(openOwner(layout, host("HOST-A")))
        assert.strictEqual(refused._tag, "IdentityUnreadable")
        assert.include(refused.message, "restore the matching identity")
        assert.isFalse(yield* fs.exists(layout.identity))
        assert.deepStrictEqual(yield* fs.readFile(layout.database), before)
        yield* fs.writeFileString(layout.identity, original)
        assert.strictEqual(yield* openOwner(layout, host("HOST-A")), owner)
      }).pipe(Effect.provide(Platform.services)),
  )

  it.effect("a database sidecar without the main file is not a fresh home", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* home
      yield* fs.writeFileString(layout.database + "-wal", "pending")
      const refused = yield* Effect.flip(loadIdentity(layout, host("HOST-A")))
      assert.strictEqual(refused._tag, "IdentityUnreadable")
      assert.isFalse(yield* fs.exists(layout.identity))
    }).pipe(Effect.provide(Platform.services)),
  )

  it.effect("a missing fingerprint is filled only after the database accepts the same owner", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* home
      const first = yield* loadIdentity(layout, host(undefined))
      const original = yield* fs.readFileString(layout.identity)
      assert.strictEqual(first.warning, "host id unreadable: no fingerprint recorded")
      assert.include(original, '"machine_id":null')
      assert.strictEqual(yield* openOwner(layout, host(undefined)), first.identity.id)
      const other = yield* home
      yield* loadIdentity(other, host(undefined))
      const swapped = yield* fs.readFileString(other.identity)
      yield* fs.writeFileString(layout.identity, swapped)
      const refused = yield* Effect.flip(openOwner(layout, host("HOST-A")))
      assert.strictEqual(refused._tag, "DatabaseOpenFailed")
      assert.strictEqual(yield* fs.readFileString(layout.identity), swapped)
      yield* fs.writeFileString(layout.identity, original)
      assert.strictEqual(yield* openOwner(layout, host("HOST-A")), first.identity.id)
      assert.strictEqual(
        yield* fs.readFileString(layout.identity),
        `${JSON.stringify({ ...first.identity, machine_id: "HOST-A" })}\n`,
      )
    }).pipe(Effect.provide(Platform.services)),
  )

  it.effect("an unreadable host id warns and keeps a stored fingerprint", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* home
      const first = yield* loadIdentity(layout, host("HOST-A"))
      const original = yield* fs.readFileString(layout.identity)
      const kept = yield* loadIdentity(layout, host(undefined))
      assert.deepStrictEqual(kept.identity, first.identity)
      assert.strictEqual(kept.warning, "host id unreadable: identity kept")
      assert.strictEqual(yield* fs.readFileString(layout.identity), original)
    }).pipe(Effect.provide(Platform.services)),
  )

  it.effect("malformed JSON and ids other than lowercase UUIDv4 are refused and left untouched", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* home
      const invalid = ["nope", "00000000-0000-7000-8000-000000000000", "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"]

      for (const text of ["{not json", ...invalid.map((id) => JSON.stringify({ id, name: "x", machine_id: null }))]) {
        yield* fs.writeFileString(layout.identity, text)
        const refused = yield* Effect.flip(loadIdentity(layout, host("HOST-A")))
        assert.strictEqual(refused._tag, "IdentityUnreadable")
        assert.include(refused.message, "restore the matching identity")
        assert.strictEqual(yield* fs.readFileString(layout.identity), text)
      }
    }).pipe(Effect.provide(Platform.services)),
  )

  it.live("vibestd refuses to start on a malformed identity file and opens no database", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const layout = yield* tempDaemonLayout()
      yield* fs.writeFileString(layout.identity, "garbage")

      const env = { HOME: layout.home, VIBEST_HOME: layout.home, TMPDIR: layout.home }
      const run = yield* runVibestd(layout.home, env)

      assert.strictEqual(run.code, 1)
      assert.include(run.stderr, "is not a vibest identity file")
      assert.isFalse(yield* fs.exists(layout.database))
      assert.strictEqual(yield* fs.readFileString(layout.identity), "garbage")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})

describe("host id readers", () => {
  it.effect("ioreg output gives its IOPlatformUUID", () =>
    Effect.gen(function* () {
      assert.strictEqual(ioregUuid(IOREG), "CE07E143-6F61-59EE-8C81-950A88D74A2A")
      assert.strictEqual(yield* readHostId({ ioreg: Effect.succeed(IOREG), files: [] }), ioregUuid(IOREG))
      assert.isUndefined(yield* readHostId({ ioreg: Effect.succeed("nothing"), files: [] }))
      assert.isUndefined(yield* readHostId({ ioreg: Effect.fail(new Error("no ioreg")), files: [] }))
      assert.strictEqual(shortHostName("box.example.com"), "box")
    }).pipe(Effect.provide(Platform.services)),
  )

  it.effect("machine-id files: the first line, the dbus fallback, and missing or empty files", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* tempDirectory("vibest-machine-id-")
      const etc = path.join(dir, "etc-machine-id")
      const dbus = path.join(dir, "dbus-machine-id")
      assert.isUndefined(yield* readHostId({ files: [etc, dbus] }))
      yield* fs.writeFileString(dbus, "dbus-id\n")
      assert.strictEqual(yield* readHostId({ files: [etc, dbus] }), "dbus-id")
      yield* fs.writeFileString(etc, "\n")
      assert.strictEqual(yield* readHostId({ files: [etc, dbus] }), "dbus-id", "an empty file is skipped")
      yield* fs.writeFileString(etc, "etc-id\nmore\n")
      assert.strictEqual(yield* readHostId({ files: [etc, dbus] }), "etc-id")
      yield* fs.writeFileString(etc, "")
      yield* fs.writeFileString(dbus, "")
      assert.isUndefined(yield* readHostId({ files: [etc, dbus] }))
    }).pipe(Effect.provide(Platform.services)),
  )

  it.effect("a reader slower than 2 s is unreadable", () =>
    Effect.gen(function* () {
      const slow = yield* Effect.forkChild(readHostId({ ioreg: Effect.never, files: [] }))
      yield* TestClock.adjust(Duration.sum(HOST_ID_TIMEOUT, Duration.millis(1)))
      assert.isUndefined(yield* Fiber.join(slow))
    }).pipe(Effect.provide(Platform.services)),
  )
})
