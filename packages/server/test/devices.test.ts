import { assert, describe, it } from "@effect/vitest"
import { DeviceStore } from "@vibest/core/device/store"
import { PlatformNode } from "@vibest/core/effect/platform"
import { testIdentity, testIdentityLayer } from "@vibest/core/fakes/db"
import { until, yieldToIo } from "@vibest/core/fakes/observe"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import * as Spawner from "@vibest/core/fakes/spawner"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Identity } from "@vibest/core/identity"
import { TailscalePortTaken } from "@vibest/schema/device"
import { Devices } from "@vibest/server/devices"
import { Tailscale } from "@vibest/server/tailscale"
import { LayerNode } from "@vibest/util/layer-node"
import { Duration, Effect, Fiber, Layer, type Scope } from "effect"
import { Digest } from "effect/crypto"
import { TestClock } from "effect/testing"

const PORT = 4100

interface Host {
  state?: string
  https?: boolean
  denied?: boolean
  serving?: Record<string, string>
}

const tailscaleOf = (host: Host) =>
  Spawner.make(({ args }) => {
    if (args[0] === "status")
      return {
        stdout: JSON.stringify({
          BackendState: host.state ?? "Running",
          Self: { DNSName: "Mini.tail1.ts.net.", CapMap: host.https === false ? {} : { https: null } },
        }),
      }

    const serving = (host.serving ??= {})

    if (args[1] === "status")
      return {
        stdout: JSON.stringify({
          TCP: Object.fromEntries(Object.keys(serving).map((port) => [port, { HTTPS: true }])),
          Web: Object.fromEntries(
            Object.entries(serving).map(([port, target]) => [
              `mini.tail1.ts.net:${port}`,
              { Handlers: { "/": { Proxy: target } } },
            ]),
          ),
        }),
      }

    if (host.denied) return { exitCode: 1, stderr: "sending serve config: Access denied: serve config denied\n" }
    serving[args[2]!.slice("--https=".length)] = args[3]!

    return {}
  })

const devicesOn = (spawner: Spawner.FakeSpawner) =>
  LayerNode.compile(LayerNode.group([Devices.node, DeviceStore.node]), {
    replacements: [
      Identity.node.replace(testIdentityLayer),
      PlatformNode.sqlClientLayer.replace(Layer.succeed(PlatformNode.SqlClientLayer, Layer.fresh(memorySqlOnly))),
      PlatformNode.secureRandom.replace(fakeRandom),
      PlatformNode.digest.replace(Digest.layerWebCrypto),
      PlatformNode.childProcessSpawner.replace(spawner.layer),
    ],
  })

const codeOf = (url: string) => new URL(url).searchParams.get("code") ?? ""

const signIn = (devices: Devices.Interface, url: string, via: "local" | "tailscale" = "tailscale") =>
  devices.signIn(codeOf(url), "Phone").pipe(Effect.provideService(Devices.CurrentDoor, via))

const run = <A, E>(
  host: Host,
  test: (
    devices: Devices.Interface,
    calls: Spawner.FakeSpawner["calls"],
  ) => Effect.Effect<A, E, DeviceStore.Service | Scope.Scope>,
) => {
  const spawner = tailscaleOf(host)

  return Effect.gen(function* () {
    const devices = yield* Devices.Service
    yield* devices.listen(PORT)

    return yield* test(devices, spawner.calls)
  }).pipe(Effect.scoped, Effect.provide(devicesOn(spawner)))
}

describe("signed-in devices", () => {
  it.effect(
    "a link serves the address once, signs one phone in, and its token admits it there until it is removed",
    () => {
      const host: Host = {}

      return run(host, (devices) =>
        Effect.gen(function* () {
          const { url } = yield* devices.add(undefined)
          assert.match(url, /^https:\/\/mini\.tail1\.ts\.net\/auth\/enter\?code=[0-9a-f]{32}$/)
          assert.deepStrictEqual(host.serving, { "443": `http://127.0.0.1:${PORT}` })
          assert.strictEqual(devices.tailnet(), "mini.tail1.ts.net")

          const other = (yield* devices.add(undefined)).url
          yield* devices.spend(codeOf(other), "tailscale")
          assert.strictEqual((yield* Effect.flip(signIn(devices, other)))._tag, "InvalidDeviceCode")

          assert.strictEqual((yield* Effect.flip(signIn(devices, url, "local")))._tag, "InvalidDeviceCode")
          const phone = yield* signIn(devices, url)
          assert.deepInclude(phone, { environmentId: testIdentity.id, name: "test-host" })
          assert.strictEqual((yield* Effect.flip(signIn(devices, url)))._tag, "InvalidDeviceCode")

          assert.deepStrictEqual(yield* devices.admit(phone.token, "tailscale"), {
            deviceId: phone.deviceId,
            renewed: false,
          })
          assert.isUndefined(yield* devices.admit(phone.token, "local"))
          assert.isUndefined(yield* devices.admit("0".repeat(64), "tailscale"))

          const store = yield* DeviceStore.Service
          assert.isUndefined(yield* store.byTokenHash(phone.token))
          assert.deepStrictEqual(yield* devices.list, [
            { deviceId: phone.deviceId, name: "Phone", via: "tailscale", createdAt: 0, usedAt: 0 },
          ])

          const open = yield* Effect.forkChild(devices.signedOut(phone.deviceId))
          yield* Effect.yieldNow
          yield* devices.remove(phone.deviceId)
          yield* Fiber.join(open)
          yield* devices.signedOut(phone.deviceId)
          assert.isUndefined(yield* devices.admit(phone.token, "tailscale"))
          assert.strictEqual((yield* Effect.flip(devices.remove(phone.deviceId)))._tag, "DeviceNotFound")
        }),
      )
    },
  )

  it.effect("a Tailscale code ends after 5 minutes and a local one after 60 seconds", () =>
    run({}, (devices) =>
      Effect.gen(function* () {
        const far = (yield* devices.add(undefined)).url
        const near = yield* devices.openLocal("/p/prj_1")
        assert.match(near, /^http:\/\/127\.0\.0\.1:4100\/auth\/enter\?code=[0-9a-f]{32}&next=%2Fp%2Fprj_1$/)
        yield* TestClock.adjust(Devices.LOCAL_LINK)
        assert.isUndefined(yield* devices.enter(codeOf(near), "Safari", "local"))
        yield* TestClock.adjust(Duration.subtract(Devices.TAILSCALE_LINK, Devices.LOCAL_LINK))
        assert.isUndefined(yield* devices.enter(codeOf(far), "Safari", "tailscale"))
      }),
    ),
  )

  it.effect("a device stays signed in while it is used and ends 30 days after its last use", () =>
    run({}, (devices) =>
      Effect.gen(function* () {
        const { token } = yield* signIn(devices, (yield* devices.add(undefined)).url)
        yield* TestClock.adjust("20 days")
        assert.isTrue((yield* devices.admit(token, "tailscale"))?.renewed)
        assert.isFalse((yield* devices.admit(token, "tailscale"))?.renewed)
        yield* TestClock.adjust("20 days")
        assert.isDefined(yield* devices.admit(token, "tailscale"))
        yield* TestClock.adjust("30 days")
        assert.isUndefined(yield* devices.admit(token, "tailscale"))
        assert.deepStrictEqual(yield* devices.list, [])
      }),
    ),
  )

  it.effect("an address of something else is left alone, and another port keeps its place in later links", () => {
    const host: Host = { serving: { "443": "http://127.0.0.1:3000" } }

    return run(host, (devices) =>
      Effect.gen(function* () {
        const taken = yield* Effect.flip(devices.add(undefined))
        assert.instanceOf(taken, TailscalePortTaken)
        assert.deepStrictEqual(host.serving, { "443": "http://127.0.0.1:3000" })

        for (const asked of [8443, undefined])
          assert.match((yield* devices.add(asked)).url, /^https:\/\/mini\.tail1\.ts\.net:8443\//)
      }),
    )
  })

  it.effect("the address follows vibestd to a new port, and is not made again once the person took it away", () => {
    const host: Host = {}

    return run(host, (devices, calls) =>
      Effect.gen(function* () {
        yield* devices.add(undefined)
        yield* devices.listen(4200)
        yield* until(
          Effect.sync(() => host.serving?.["443"]),
          (target) => target === "http://127.0.0.1:4200",
        )
        delete host.serving!["443"]
        const before = calls.length
        yield* devices.listen(4300)
        yield* until(
          Effect.sync(() => calls.length),
          (count) => count > before,
        )
        yield* yieldToIo
        assert.deepStrictEqual(host.serving, {})
      }),
    )
  })

  it.effect("says what is missing in Tailscale", () =>
    Effect.gen(function* () {
      for (const [host, reason] of [
        [{ state: "NeedsLogin" }, "not_connected"],
        [{ https: false }, "https_off"],
        [{ denied: true }, "not_allowed"],
      ] as const) {
        const error = yield* run(host, (devices) => Effect.flip(devices.add(undefined)))
        assert.deepInclude(error, { reason, actionBy: "user" })
      }
    }),
  )
})

it.effect("the Tailscale app's own program is used when none is on the PATH", () =>
  Effect.gen(function* () {
    const tailscale = yield* Tailscale.Service
    assert.strictEqual(yield* tailscale.name, "mini.tail1.ts.net")
  }).pipe(Effect.provide(Tailscale.layer.pipe(Layer.provide(tailscaleOf({}).layer)))),
)
