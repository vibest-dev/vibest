import { assert, describe, it } from "@effect/vitest"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { Environment } from "@vibest/schema/environment"
import type { EventStream } from "@vibest/schema/event-stream"
import { randomId } from "@vibest/schema/id"
import {
  classifyChassisType,
  classifyDarwinModel,
  classifyLinux,
  parseIoregProductName,
  probeEnvironmentKind,
} from "@vibest/server/environment/kind"
import { until, untilVirtual } from "@vibest/testkit/fakes"
import { machineName, Net, repoStack, ssh } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { fakeHandle } from "@vibest/util/fakes/fake-handle"
import { Effect, FileSystem, Layer, Queue, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

const makeSpawner = (responses: Readonly<Record<string, string>>, calls: Array<string>) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) => {
      if (!ChildProcess.isStandardCommand(command)) return Effect.die("unexpected piped command")
      const rendered = [command.command, ...command.args].join(" ")
      calls.push(rendered)

      return Effect.succeed(fakeHandle(Stream.make(new TextEncoder().encode(responses[rendered] ?? ""))))
    }),
  )

describe("machine kind classification", () => {
  it("extracts ioreg product-name and classifies macOS models", () => {
    assert.strictEqual(parseIoregProductName(`"product-name" = <"Mac mini (2024)">`), "Mac mini (2024)")
    assert.strictEqual(parseIoregProductName(`"product-name" = "Mac Studio"`), "Mac Studio")
    assert.isUndefined(parseIoregProductName(`"product-name" = <>`))

    assert.strictEqual(classifyDarwinModel("Mac mini (2024)"), "mac-mini")
    assert.strictEqual(classifyDarwinModel("Macmini9,1"), "mac-mini")
    assert.strictEqual(classifyDarwinModel("Mac Studio (2023)"), "mac-studio")
    assert.strictEqual(classifyDarwinModel("MacBook Pro (16-inch, 2023)"), "laptop")
    assert.strictEqual(classifyDarwinModel("MacBookAir10,1"), "laptop")
    assert.strictEqual(classifyDarwinModel("iMac21,1"), "desktop")
    assert.strictEqual(classifyDarwinModel("Mac Pro (2023)"), "desktop")
    assert.isUndefined(classifyDarwinModel("Mac16,10"))
  })

  it("classifies Linux WSL, cloud DMI, Apple DMI, non-cloud bare-metal, chassis codes, and fallback", () => {
    assert.strictEqual(
      classifyLinux({
        release: "5.15.153.1-microsoft-standard-WSL2",
        sysVendor: "Microsoft Corporation",
        productName: "Virtual Machine",
        chassisType: "10",
      }),
      "linux",
    )

    assert.strictEqual(
      classifyLinux({ release: "6.8.0", sysVendor: "Amazon EC2", productName: "t3.medium", chassisType: "1" }),
      "cloud",
    )
    assert.strictEqual(
      classifyLinux({ release: "6.8.0", sysVendor: "Google", productName: "Google Compute Engine" }),
      "cloud",
    )
    assert.strictEqual(
      classifyLinux({ release: "6.8.0", sysVendor: "Microsoft Corporation", productName: "Virtual Machine" }),
      "cloud",
    )
    assert.strictEqual(classifyLinux({ release: "6.8.0", sysVendor: "RackNerd", productName: "Standard PC" }), "cloud")
    assert.strictEqual(
      classifyLinux({ release: "6.8.0", sysVendor: "Oracle Corporation", productName: "VirtualBox" }),
      "cloud",
    )

    assert.strictEqual(
      classifyLinux({ release: "6.8.0", sysVendor: "Google", productName: "Eve", chassisType: "9" }),
      "laptop",
    )
    assert.strictEqual(
      classifyLinux({
        release: "6.8.0",
        sysVendor: "Oracle Corporation",
        productName: "ORACLE SERVER X9-2",
        chassisType: "23",
      }),
      "server",
    )
    assert.strictEqual(
      classifyLinux({
        release: "6.8.0",
        sysVendor: "Microsoft Corporation",
        productName: "Surface Laptop 4",
        chassisType: "10",
      }),
      "laptop",
    )

    assert.strictEqual(
      classifyLinux({ release: "6.8.0-asahi", sysVendor: "Apple Inc.", productName: "MacBookAir10,1" }),
      "laptop",
    )

    assert.strictEqual(classifyChassisType("10"), "laptop")
    assert.strictEqual(classifyChassisType("31"), "laptop")
    assert.strictEqual(classifyChassisType("3"), "desktop")
    assert.strictEqual(classifyChassisType("35"), "desktop")
    assert.strictEqual(classifyChassisType("17"), "server")
    assert.strictEqual(classifyChassisType("24"), "server")
    assert.strictEqual(classifyChassisType("28"), "server")
    assert.isUndefined(classifyChassisType("99"))

    assert.strictEqual(classifyLinux({ release: "6.8.0" }), "server")
  })
})

describe("probeEnvironmentKind", () => {
  it.effect("probes ioreg on darwin, falls back to sysctl when needed, and defaults to server", () =>
    Effect.gen(function* () {
      const calls: Array<string> = []

      const kind = yield* probeEnvironmentKind({ platform: "darwin", release: "24.0.0" }).pipe(
        Effect.provide(
          Layer.merge(
            FileSystem.layerNoop({}),
            makeSpawner(
              {
                "/usr/sbin/ioreg -rd1 -n product": "",
                "/usr/sbin/sysctl -n hw.model": "MacBookPro18,1\n",
              },
              calls,
            ),
          ),
        ),
      )

      assert.strictEqual(kind, "laptop")
      assert.deepStrictEqual(calls, ["/usr/sbin/ioreg -rd1 -n product", "/usr/sbin/sysctl -n hw.model"])

      const unknown = yield* probeEnvironmentKind({ platform: "darwin", release: "24.0.0" }).pipe(
        Effect.provide(
          Layer.merge(
            FileSystem.layerNoop({}),
            makeSpawner({ "/usr/sbin/ioreg -rd1 -n product": "", "/usr/sbin/sysctl -n hw.model": "Mac16,10\n" }, []),
          ),
        ),
      )

      assert.strictEqual(unknown, "server")

      const other = yield* probeEnvironmentKind({ platform: "freebsd", release: "14.0" }).pipe(
        Effect.provide(Layer.merge(FileSystem.layerNoop({}), makeSpawner({}, []))),
      )

      assert.strictEqual(other, "server")
    }),
  )

  it.effect("reads Linux DMI files once and short-circuits on WSL", () =>
    Effect.gen(function* () {
      const reads: Array<string> = []
      const spawner = makeSpawner({}, [])

      const contents = new Map<string, string>([
        ["/sys/class/dmi/id/sys_vendor", "RackNerd\n"],
        ["/sys/class/dmi/id/product_name", "Standard PC\n"],
        ["/sys/class/dmi/id/chassis_type", "1\n"],
      ])

      const fs = FileSystem.layerNoop({
        readFileString: (path) => {
          reads.push(path)

          return Effect.succeed(contents.get(path) ?? "")
        },
      })

      const wslKind = yield* probeEnvironmentKind({
        platform: "linux",
        release: "5.15.153.1-microsoft-standard-WSL2",
      }).pipe(Effect.provide(Layer.merge(fs, spawner)))

      assert.strictEqual(wslKind, "linux")
      assert.deepStrictEqual(reads, [])

      const cloudKind = yield* probeEnvironmentKind({
        platform: "linux",
        release: "6.8.0-45-generic",
      }).pipe(Effect.provide(Layer.merge(fs, spawner)))

      assert.strictEqual(cloudKind, "cloud")
      assert.lengthOf(reads, 3)
    }),
  )
})

describe("environment kind across server.ping, server.connected, environment.list, and peer handshake", () => {
  it.effect("exposes local machineKind and propagates remote kind over remote.hello; omits when never connected", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* repoStack(net, { machineKind: "mac-mini" })
      const b = yield* repoStack(net, { machineKind: "cloud" })
      const c = yield* repoStack(net, { machineKind: "desktop" })

      net.route("b-host", b.layout.socket)
      net.fail("offline-host", 255, "ssh: connect to host offline-host port 22: Connection refused")

      const pingA = yield* a.cli(a.raw["server.server"]["server.ping"]())
      assert.strictEqual(pingA.machineKind, "mac-mini")

      const events = yield* Queue.unbounded<EventStream.Item>()
      yield* withHeaders(a.raw["server.event"]["event.subscribe"]({ query: {} }), cliHeaders()).pipe(
        Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Queue.offer(events, event)))),
        Effect.forkScoped,
      )
      assert.include(yield* Queue.take(events), { type: "server.connected", environmentId: a.id })

      const added = yield* a.cli(
        a.raw["server.environment"]["environment.add"]({
          payload: { name: machineName("racknerd"), target: ssh("b-host") },
        }),
      )

      assert.strictEqual(added.environment.kind, "cloud")

      yield* a.db.remote.addEnvironment({
        name: Environment.Name.make("offline-box"),
        target: ssh("offline-host"),
        environmentId: Environment.Id.make(randomId()),
      })

      const listed = yield* until(
        a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows.some((row) => row.name === "racknerd" && row.status === "connected"),
      )

      assert.strictEqual(listed.find((row) => row.name === "racknerd")?.kind, "cloud")
      assert.isUndefined(listed.find((row) => row.name === "offline-box")?.kind)

      for (;;) {
        const event = yield* Queue.take(events)

        if (
          event.type === "environment.updated" &&
          event.data.environment.name === "racknerd" &&
          event.data.environment.kind
        ) {
          assert.strictEqual(event.environmentId, a.id)
          assert.strictEqual(event.data.environment.environmentId, b.id)
          assert.strictEqual(event.data.environment.kind, "cloud")
          break
        }
      }

      const sessions = yield* a.cli(a.raw["server.session"]["session.list"]({ headers: {}, query: {} }))
      assert.strictEqual(sessions.environments.find((m) => m.name === "racknerd")?.kind, "cloud")
      assert.isUndefined(sessions.environments.find((m) => m.name === "offline-box")?.kind)

      const ping = yield* a.cli(a.raw["server.server"]["server.ping"]({}))
      assert.strictEqual(ping.machineKind, "mac-mini")

      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")

      const unreachable = yield* until(
        a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows.find((row) => row.name === "racknerd")?.status === "unreachable",
      )

      assert.strictEqual(unreachable.find((row) => row.name === "racknerd")?.kind, "cloud")

      net.route("b-host", c.layout.socket)

      const different = yield* untilVirtual(
        a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows.find((row) => row.name === "racknerd")?.why?.startsWith("a different vibestd") === true,
      )

      assert.isUndefined(different.find((row) => row.name === "racknerd")?.kind)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
