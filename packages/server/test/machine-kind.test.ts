import { assert, describe, it } from "@effect/vitest"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import type { WatchEvent } from "@vibest/protocol/schemas"
import { randomId } from "@vibest/schema/id"
import {
  classifyChassisType,
  classifyDarwinModel,
  classifyLinux,
  parseEnvKind,
  parseIoregProductName,
  probeMachineKind,
} from "@vibest/server/machine/kind"
import { until, untilVirtual } from "@vibest/testkit/fakes"
import { Net, repoStack } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Effect, FileSystem, Layer, Predicate, Sink, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

const isSnapshot = (e: WatchEvent): e is Extract<WatchEvent, { _tag: "Snapshot" }> => Predicate.isTagged(e, "Snapshot")

const makeHandle = (stdout: string) => {
  const bytes = Stream.make(new TextEncoder().encode(stdout))

  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    unref: Effect.succeed(Effect.void),
    stdin: Sink.drain,
    stdout: bytes,
    stderr: Stream.empty,
    all: bytes,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
  })
}

const makeSpawner = (responses: Readonly<Record<string, string>>, calls: Array<string>) =>
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) => {
      if (!ChildProcess.isStandardCommand(command)) return Effect.die("unexpected piped command")
      const rendered = [command.command, ...command.args].join(" ")
      calls.push(rendered)

      return Effect.succeed(makeHandle(responses[rendered] ?? ""))
    }),
  )

describe("machine kind classification", () => {
  it("parses VIBEST_MACHINE_KIND override and ignores invalid values", () => {
    assert.strictEqual(parseEnvKind("mac-mini"), "mac-mini")
    assert.strictEqual(parseEnvKind("  CLOUD  "), "cloud")
    assert.isUndefined(parseEnvKind(undefined))
    assert.isUndefined(parseEnvKind(""))
    assert.isUndefined(parseEnvKind("toaster"))
  })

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

describe("probeMachineKind", () => {
  it.effect("short-circuits on valid VIBEST_MACHINE_KIND and ignores invalid override", () =>
    Effect.gen(function* () {
      const calls: Array<string> = []
      const spawner = makeSpawner({ "/usr/sbin/ioreg -rd1 -n product": '"product-name" = <"Mac mini (2024)">' }, calls)

      const fs = FileSystem.layerNoop({
        readFileString: () => Effect.die("should not read files"),
      })

      const overridden = yield* probeMachineKind({
        platform: "darwin",
        release: "24.0.0",
        envKind: "mac-studio",
      }).pipe(Effect.provide(Layer.merge(fs, spawner)))

      assert.strictEqual(overridden, "mac-studio")
      assert.deepStrictEqual(calls, [])

      const fellThrough = yield* probeMachineKind({
        platform: "darwin",
        release: "24.0.0",
        envKind: "not-a-kind",
      }).pipe(Effect.provide(Layer.merge(fs, spawner)))

      assert.strictEqual(fellThrough, "mac-mini")
      assert.deepStrictEqual(calls, ["/usr/sbin/ioreg -rd1 -n product"])
    }),
  )

  it.effect("probes ioreg on darwin, falls back to sysctl when needed, and defaults to server", () =>
    Effect.gen(function* () {
      const calls: Array<string> = []

      const kind = yield* probeMachineKind({ platform: "darwin", release: "24.0.0" }).pipe(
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

      const unknown = yield* probeMachineKind({ platform: "darwin", release: "24.0.0" }).pipe(
        Effect.provide(
          Layer.merge(
            FileSystem.layerNoop({}),
            makeSpawner({ "/usr/sbin/ioreg -rd1 -n product": "", "/usr/sbin/sysctl -n hw.model": "Mac16,10\n" }, []),
          ),
        ),
      )

      assert.strictEqual(unknown, "server")

      const other = yield* probeMachineKind({ platform: "freebsd", release: "14.0" }).pipe(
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

      const wslKind = yield* probeMachineKind({
        platform: "linux",
        release: "5.15.153.1-microsoft-standard-WSL2",
      }).pipe(Effect.provide(Layer.merge(fs, spawner)))

      assert.strictEqual(wslKind, "linux")
      assert.deepStrictEqual(reads, [])

      const cloudKind = yield* probeMachineKind({
        platform: "linux",
        release: "6.8.0-45-generic",
      }).pipe(Effect.provide(Layer.merge(fs, spawner)))

      assert.strictEqual(cloudKind, "cloud")
      assert.lengthOf(reads, 3)
    }),
  )
})

describe("machine kind across daemon.ping, watch snapshot, machine.list, and peer handshake", () => {
  it.effect("exposes local machineKind and propagates remote kind over remote.hello; omits when never connected", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* repoStack(net, { machineKind: "mac-mini" })
      const b = yield* repoStack(net, { machineKind: "cloud" })
      const c = yield* repoStack(net, { machineKind: "desktop" })

      net.route("b-host", b.layout.socket)
      net.fail("offline-host", 255, "ssh: connect to host offline-host port 22: Connection refused")

      const pingA = yield* a.cli(a.raw["server.server"]["daemon.ping"]())
      assert.strictEqual(pingA.machineKind, "mac-mini")

      const added = yield* a.cli(
        a.raw["server.machine"]["machine.add"]({ payload: { name: "racknerd", target: "b-host" } }),
      )

      assert.strictEqual(added.kind, "cloud")

      yield* a.db.remote.addMachine({ name: "offline-box", target: "offline-host", remoteId: randomId() })

      const listed = yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) =>
        rows.some((row) => row.name === "racknerd" && row.state === "connected"),
      )

      assert.strictEqual(listed.find((row) => row.name === "racknerd")?.kind, "cloud")
      assert.isUndefined(listed.find((row) => row.name === "offline-box")?.kind)

      const sessions = yield* a.cli(a.raw["server.session"]["session.list"]({ query: {} }))
      assert.strictEqual(sessions.machines.find((m) => m.name === "racknerd")?.kind, "cloud")
      assert.isUndefined(sessions.machines.find((m) => m.name === "offline-box")?.kind)

      const snapChunk = yield* until(
        withHeaders(
          a.raw["server.watch"]
            ["watch.subscribe"]({})
            .pipe(Effect.flatMap((stream) => stream.pipe(Stream.take(1), Stream.runCollect))),
          cliHeaders(a.layout.home),
        ),
        (chunk) => {
          const first = chunk[0]

          return (
            first !== undefined &&
            isSnapshot(first) &&
            first.machines.some((m) => m.name === "racknerd" && m.state === "connected" && m.kind === "cloud")
          )
        },
      )

      const snapshot = snapChunk[0]!
      assert.isTrue(isSnapshot(snapshot))

      if (!isSnapshot(snapshot)) return

      assert.strictEqual(snapshot.machineKind, "mac-mini")
      assert.strictEqual(snapshot.machines.find((m) => m.name === "racknerd")?.kind, "cloud")

      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")

      const unreachable = yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({})),
        (rows) => rows.find((row) => row.name === "racknerd")?.state === "unreachable",
      )

      assert.strictEqual(unreachable.find((row) => row.name === "racknerd")?.kind, "cloud")

      net.route("b-host", c.layout.socket)

      const different = yield* untilVirtual(
        a.cli(a.raw["server.machine"]["machine.list"]({})),
        (rows) => rows.find((row) => row.name === "racknerd")?.state === "different",
      )

      assert.isUndefined(different.find((row) => row.name === "racknerd")?.kind)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
