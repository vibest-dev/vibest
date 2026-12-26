import { assert, describe, it } from "@effect/vitest"
import { DeviceStore } from "@vibest/core/device/store"
import { PlatformNode } from "@vibest/core/effect/platform"
import { testIdentity, testIdentityLayer } from "@vibest/core/fakes/db"
import { until } from "@vibest/core/fakes/observe"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import * as Spawner from "@vibest/core/fakes/spawner"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Identity } from "@vibest/core/identity"
import { TailscalePortTaken } from "@vibest/schema/device"
import { Devices } from "@vibest/server/devices"
import { Tailscale } from "@vibest/server/tailscale"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Exit, Fiber, Layer, PlatformError, Scope } from "effect"
import { Digest } from "effect/crypto"
import { TestClock } from "effect/testing"

const HERE = "http://127.0.0.1:4100"
const ELSEWHERE = "http://127.0.0.1:3000"

interface Host {
  installed?: string
  state?: string
  https?: boolean
  denied?: boolean
  serving?: Record<string, string>
  asked?: number
}

const tailscaleOf = (host: Host) =>
  Spawner.make(({ command, args, env }) => {
    if (command !== (host.installed ?? "tailscale"))
      return Effect.fail(
        PlatformError.systemError({
          // oxlint-disable-next-line anti-slop-effect/no-manual-tagged-construction -- systemError is the constructor
          _tag: "NotFound",
          module: "ChildProcess",
          method: "spawn",
          pathOrDescriptor: command,
        }),
      )

    if (command.startsWith("/Applications/") && env?.["TAILSCALE_BE_CLI"] !== "1") return { exitCode: 1 }

    if (args[0] === "status") {
      host.asked = (host.asked ?? 0) + 1

      return {
        stdout: JSON.stringify({
          BackendState: host.state ?? "Running",
          Self: { DNSName: "Mini.tail1.ts.net.", CapMap: host.https === false ? {} : { https: null } },
        }),
      }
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

    if (args[2] === "off") delete serving[args[1]!.slice("--https=".length)]
    else serving[args[2]!.slice("--https=".length)] = args[3]!

    return {}
  })

const at = (httpsPort = 443) =>
  httpsPort === 443 ? "https://mini.tail1.ts.net" : `https://mini.tail1.ts.net:${httpsPort}`

const codeOf = (url: string) => new URL(url).searchParams.get("code") ?? ""

const signIn = (devices: Devices.Interface, url: string) => devices.signIn(codeOf(url), "Phone")

const paired = (devices: Devices.Interface, httpsPort?: number) =>
  Effect.flatMap(devices.add(httpsPort), ({ url }) => signIn(devices, url))

const servingIs = (host: Host, expected: Record<string, string>) =>
  Effect.asVoid(
    until(
      Effect.sync(() => JSON.stringify(host.serving ?? {})),
      (serving) => serving === JSON.stringify(expected),
    ),
  )

const built = Effect.gen(function* () {
  const scope = yield* Scope.fork(yield* Effect.scope)
  const devices = Context.get(yield* Layer.buildWithScope(Layer.fresh(Devices.layer), scope), Devices.Service)

  return { devices, stop: Scope.close(scope, Exit.void) }
})

const vibestd = (url = HERE) => Effect.tap(built, ({ devices }) => devices.listen(url))

const computer = (host: Host) =>
  LayerNode.compile(
    LayerNode.group([DeviceStore.node, Tailscale.node, Identity.node, PlatformNode.secureRandom, PlatformNode.digest]),
    {
      replacements: [
        Identity.node.replace(testIdentityLayer),
        PlatformNode.sqlClientLayer.replace(Layer.succeed(PlatformNode.SqlClientLayer, Layer.fresh(memorySqlOnly))),
        PlatformNode.secureRandom.replace(fakeRandom),
        PlatformNode.digest.replace(Digest.layerWebCrypto),
        PlatformNode.childProcessSpawner.replace(tailscaleOf(host).layer),
      ],
    },
  )

describe("signed-in phones", () => {
  it.effect("a link signs one phone in, and its token admits it until it is removed", () => {
    const host: Host = {}

    return Effect.gen(function* () {
      const { devices } = yield* vibestd()
      const { url } = yield* devices.add(undefined)
      assert.match(url, /^https:\/\/mini\.tail1\.ts\.net\/auth\/enter\?code=[0-9a-f]{32}$/)
      assert.deepStrictEqual(host.serving, { "443": HERE })
      assert.strictEqual(devices.tailnet(), "mini.tail1.ts.net")

      const phone = yield* signIn(devices, url)
      assert.deepInclude(phone, { environmentId: testIdentity.id, name: "test-host" })
      assert.strictEqual((yield* Effect.flip(signIn(devices, url)))._tag, "InvalidDeviceCode")
      assert.strictEqual(yield* devices.admit(phone.token), phone.deviceId)
      assert.isUndefined(yield* devices.admit("0".repeat(64)))

      const store = yield* DeviceStore.Service
      assert.isUndefined(yield* store.byTokenHash(phone.token))
      assert.deepStrictEqual(yield* devices.list, [
        { deviceId: phone.deviceId, name: "Phone", createdAt: 0, usedAt: 0 },
      ])

      const open = yield* Effect.forkChild(devices.signedOut(phone.deviceId))
      yield* Effect.yieldNow
      yield* devices.remove(phone.deviceId)
      yield* Fiber.join(open)
      yield* devices.signedOut(phone.deviceId)
      assert.isUndefined(yield* devices.admit(phone.token))
      assert.strictEqual((yield* Effect.flip(devices.remove(phone.deviceId)))._tag, "DeviceNotFound")
    }).pipe(Effect.scoped, Effect.provide(computer(host)))
  })

  it.effect("a code ends after 5 minutes, and the address with it when no phone signed in", () => {
    const host: Host = {}

    return Effect.gen(function* () {
      const { devices } = yield* vibestd()
      const { url } = yield* devices.add(undefined)
      yield* TestClock.adjust(Devices.LINK)
      assert.strictEqual((yield* Effect.flip(signIn(devices, url)))._tag, "InvalidDeviceCode")
      yield* servingIs(host, {})
    }).pipe(Effect.scoped, Effect.provide(computer(host)))
  })

  it.effect("a phone stays signed in while it is used and ends 30 days after its last use", () =>
    Effect.gen(function* () {
      const { devices } = yield* vibestd()
      const { token } = yield* paired(devices)
      yield* TestClock.adjust("20 days")
      assert.isDefined(yield* devices.admit(token))
      yield* TestClock.adjust("20 days")
      assert.isDefined(yield* devices.admit(token))
      yield* TestClock.adjust("30 days")
      assert.isUndefined(yield* devices.admit(token))
      assert.deepStrictEqual(yield* devices.list, [])
    }).pipe(Effect.scoped, Effect.provide(computer({}))),
  )

  it.effect("says what is missing in Tailscale", () =>
    Effect.gen(function* () {
      for (const [host, reason] of [
        [{ installed: "/elsewhere/tailscale" }, "not_installed"],
        [{ state: "NeedsLogin" }, "not_connected"],
        [{ https: false }, "https_off"],
        [{ denied: true }, "not_allowed"],
      ] as const) {
        const error = yield* Effect.flatMap(vibestd(), ({ devices }) => Effect.flip(devices.add(undefined))).pipe(
          Effect.scoped,
          Effect.provide(computer(host)),
        )

        assert.deepInclude(error, { reason, actionBy: "user" })
      }
    }),
  )
})

describe("the address in Tailscale", () => {
  it.effect("is there while vibestd runs and a phone is signed in, and nothing else of the computer is touched", () => {
    const host: Host = { serving: { "3000": ELSEWHERE } }

    return Effect.gen(function* () {
      const first = yield* vibestd()
      const { token } = yield* paired(first.devices)
      assert.deepStrictEqual(host.serving, { "443": HERE, "3000": ELSEWHERE })
      yield* first.stop
      assert.deepStrictEqual(host.serving, { "3000": ELSEWHERE })

      const moved = "http://127.0.0.1:4200"
      const second = yield* vibestd(moved)
      yield* servingIs(host, { "443": moved, "3000": ELSEWHERE })
      const deviceId = yield* second.devices.admit(token)
      assert.isDefined(deviceId)
      yield* second.devices.remove(deviceId!)
      assert.deepStrictEqual(host.serving, { "443": moved, "3000": ELSEWHERE })
      yield* TestClock.adjust(Devices.GRACE)
      yield* servingIs(host, { "3000": ELSEWHERE })
      yield* second.stop
    }).pipe(Effect.scoped, Effect.provide(computer(host)))
  })

  it.effect("stays when a phone is added while vibestd is still starting", () => {
    const host: Host = {}

    return Effect.gen(function* () {
      const { devices } = yield* built
      const link = yield* Effect.forkChild(devices.add(undefined))
      yield* Effect.yieldNow
      yield* devices.listen(HERE)
      const { url } = yield* Fiber.join(link)
      yield* until(
        Effect.sync(() => host.asked ?? 0),
        (asked) => asked > 1,
      )
      yield* signIn(devices, url)
      assert.deepStrictEqual(host.serving, { "443": HERE })
    }).pipe(Effect.scoped, Effect.provide(computer(host)))
  })

  it.effect("left by a crash leads to the new vibestd after the next start", () => {
    const host: Host = {}

    return Effect.gen(function* () {
      yield* paired((yield* vibestd()).devices)
      const moved = "http://127.0.0.1:4200"
      yield* vibestd(moved)
      yield* servingIs(host, { "443": moved })
    }).pipe(Effect.scoped, Effect.provide(computer(host)))
  })

  it.effect("moves with another port, and an address of something else is left alone", () => {
    const host: Host = { serving: { "443": ELSEWHERE } }

    return Effect.gen(function* () {
      const { devices, stop } = yield* vibestd()
      assert.instanceOf(yield* Effect.flip(devices.add(undefined)), TailscalePortTaken)
      assert.deepStrictEqual(host.serving, { "443": ELSEWHERE })

      for (const [asked, port] of [
        [8443, 8443],
        [undefined, 8443],
        [10000, 10000],
      ] as const) {
        const { url } = yield* devices.add(asked)
        assert.isTrue(url.startsWith(`${at(port)}/`), url)
        assert.deepStrictEqual(host.serving, { "443": ELSEWHERE, [port]: HERE })
      }

      host.serving = { "443": ELSEWHERE, "10000": ELSEWHERE }
      yield* stop
      assert.deepStrictEqual(host.serving, { "443": ELSEWHERE, "10000": ELSEWHERE })
    }).pipe(Effect.scoped, Effect.provide(computer(host)))
  })

  it.effect("comes as soon as Tailscale is there when it starts after vibestd", () => {
    const host: Host = {}

    return Effect.gen(function* () {
      const first = yield* vibestd()
      yield* paired(first.devices)
      yield* first.stop
      host.state = "NoState"
      host.asked = 0
      yield* vibestd()
      yield* until(
        Effect.sync(() => host.asked ?? 0),
        (asked) => asked > 0,
      )
      host.state = "Running"
      yield* until(
        Effect.andThen(
          TestClock.adjust("1 minute"),
          Effect.sync(() => host.serving?.["443"]),
        ),
        (target) => target === HERE,
      )
    }).pipe(Effect.scoped, Effect.provide(computer(host)))
  })
})

it.effect("the Tailscale app's own program is used when none is on the PATH", () =>
  Effect.gen(function* () {
    const tailscale = yield* Tailscale.Service
    assert.strictEqual(yield* tailscale.name, "mini.tail1.ts.net")
  }).pipe(
    Effect.provide(
      Tailscale.layer.pipe(
        Layer.provide(tailscaleOf({ installed: "/Applications/Tailscale.app/Contents/MacOS/Tailscale" }).layer),
      ),
    ),
  ),
)
