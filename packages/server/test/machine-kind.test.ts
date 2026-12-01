import { assert, describe, it } from "@effect/vitest"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import type { WatchEvent } from "@vibest/protocol/schemas"
import { randomId } from "@vibest/schema/id"
import { MACHINE_KINDS, type MachineKind } from "@vibest/schema/machine"
import {
  classifyChassisType,
  classifyDarwinModel,
  classifyLinux,
  classifyMachineKind,
  Kind,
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

describe("machine kind pure classification", () => {
  it("parses VIBEST_MACHINE_KIND override for all 7 canonical kinds and ignores invalid values", () => {
    for (const kind of MACHINE_KINDS) {
      assert.strictEqual(parseEnvKind(kind), kind)
      assert.strictEqual(parseEnvKind(`  ${kind.toUpperCase()}  `), kind)
      assert.strictEqual(classifyMachineKind({ envKind: kind, platform: "darwin", ioregProduct: "MacBook Pro" }), kind)
    }

    assert.isUndefined(parseEnvKind(undefined))
    assert.isUndefined(parseEnvKind(""))
    assert.isUndefined(parseEnvKind("toaster"))
    assert.strictEqual(
      classifyMachineKind({ envKind: "invalid", platform: "darwin", ioregProduct: "Mac mini (2024)" }),
      "mac-mini",
    )
  })

  it("extracts product-name from ioreg output with or without angle brackets", () => {
    const sample = `
      "fdr-product-type" = <"Mac16,10">
      "product-name" = <"Mac mini (2024)">
      "product-soc-name" = <"Apple M4">
    `

    assert.strictEqual(parseIoregProductName(sample), "Mac mini (2024)")
    assert.strictEqual(parseIoregProductName(`"product-name" = "Mac Studio"`), "Mac Studio")
    assert.isUndefined(parseIoregProductName(`"product-name" = <>`))
    assert.isUndefined(parseIoregProductName(""))
  })

  it("classifies macOS models from marketing names and hw.model fallback", () => {
    assert.strictEqual(classifyDarwinModel("Mac mini (2024)"), "mac-mini")
    assert.strictEqual(classifyDarwinModel("Macmini9,1"), "mac-mini")
    assert.strictEqual(classifyDarwinModel("Mac Studio (2023)"), "mac-studio")
    assert.strictEqual(classifyDarwinModel("MacStudio1,1"), "mac-studio")
    assert.strictEqual(classifyDarwinModel("MacBook Pro (16-inch, 2023)"), "laptop")
    assert.strictEqual(classifyDarwinModel("MacBook Air"), "laptop")
    assert.strictEqual(classifyDarwinModel("MacBookPro18,1"), "laptop")
    assert.strictEqual(classifyDarwinModel("iMac (24-inch, M3, 2023)"), "desktop")
    assert.strictEqual(classifyDarwinModel("iMac21,1"), "desktop")
    assert.strictEqual(classifyDarwinModel("Mac Pro (2023)"), "desktop")
    assert.strictEqual(classifyDarwinModel("MacPro7,1"), "desktop")
    assert.isUndefined(classifyDarwinModel("Mac16,10"))

    assert.strictEqual(classifyMachineKind({ platform: "darwin", hwModel: "Macmini8,1" }), "mac-mini")
    assert.strictEqual(
      classifyMachineKind({ platform: "darwin", ioregProduct: "Mac16,10", hwModel: "MacBookAir10,1" }),
      "laptop",
    )
    assert.strictEqual(classifyMachineKind({ platform: "darwin", hwModel: "Mac16,10" }), "server")
  })

  it("classifies Linux WSL, cloud/virtualization DMI vendors, SMBIOS chassis types, and unknown fallback", () => {
    assert.strictEqual(
      classifyLinux({
        release: "5.15.153.1-microsoft-standard-WSL2",
        sysVendor: "Microsoft Corporation",
        productName: "Virtual Machine",
        chassisType: "10",
      }),
      "linux",
    )

    const cloudCases: ReadonlyArray<readonly [string | undefined, string | undefined]> = [
      ["Amazon EC2", "t3.medium"],
      ["AWS", ""],
      ["Google", "Google Compute Engine"],
      ["Microsoft Corporation", "Virtual Machine"],
      ["DigitalOcean", "Droplet"],
      ["Hetzner", "vServer"],
      ["Vultr", "VC2"],
      ["Linode", "Compute Instance"],
      ["Alibaba Cloud", "Alibaba Cloud ECS"],
      ["Tencent Cloud", "CVM"],
      ["Oracle Corporation", "VirtualBox"],
      ["QEMU", "Standard PC (Q35 + ICH9, 2009)"],
      ["Red Hat", "KVM"],
      ["VMware, Inc.", "VMware Virtual Platform"],
      ["innotek GmbH", "VirtualBox"],
      ["Xen", "HVM domU"],
      ["Parallels Software International Inc.", "Parallels Virtual Platform"],
      ["OpenStack Foundation", "OpenStack Nova"],
      ["RackNerd", "Standard PC"],
    ]

    for (const [sysVendor, productName] of cloudCases) {
      assert.strictEqual(
        classifyLinux({ release: "6.8.0-generic", sysVendor, productName, chassisType: "1" }),
        "cloud",
        `${sysVendor} / ${productName}`,
      )
    }

    assert.strictEqual(
      classifyLinux({
        release: "6.8.0-generic",
        sysVendor: "Microsoft Corporation",
        productName: "Surface Laptop 4",
        chassisType: "10",
      }),
      "laptop",
    )

    for (const code of ["8", "9", "10", "11", "14", "30", "31", "32"]) {
      assert.strictEqual(classifyChassisType(code), "laptop", code)
      assert.strictEqual(
        classifyLinux({ release: "6.8.0", sysVendor: "LENOVO", productName: "ThinkPad", chassisType: code }),
        "laptop",
        code,
      )
    }

    for (const code of ["3", "4", "5", "6", "7", "13", "15", "16", "35", "36"]) {
      assert.strictEqual(classifyChassisType(code), "desktop", code)
      assert.strictEqual(
        classifyLinux({ release: "6.8.0", sysVendor: "Dell Inc.", productName: "OptiPlex", chassisType: code }),
        "desktop",
        code,
      )
    }

    for (const code of ["17", "23", "25", "28", "29"]) {
      assert.strictEqual(classifyChassisType(code), "server", code)
      assert.strictEqual(
        classifyLinux({ release: "6.8.0", sysVendor: "Supermicro", productName: "SYS-1029P", chassisType: code }),
        "server",
        code,
      )
    }

    assert.isUndefined(classifyChassisType("99"))
    assert.isUndefined(classifyChassisType("not-a-number"))
    assert.strictEqual(classifyLinux({ release: "6.8.0" }), "server")
    assert.strictEqual(classifyMachineKind({ platform: "freebsd" }), "server")
  })
})

describe("probeMachineKind and Kind.layer", () => {
  it.effect("short-circuits on valid VIBEST_MACHINE_KIND without running probes", () =>
    Effect.gen(function* () {
      const calls: Array<string> = []
      const spawner = makeSpawner({}, calls)

      const fs = FileSystem.layerNoop({
        readFileString: () => Effect.die("should not read files"),
      })

      const kind = yield* probeMachineKind({
        platform: "darwin",
        release: "24.0.0",
        envKind: "mac-studio",
      }).pipe(Effect.provide(Layer.merge(fs, spawner)))

      assert.strictEqual(kind, "mac-studio")
      assert.deepStrictEqual(calls, [])
    }),
  )

  it.effect("probes ioreg on darwin and falls back to sysctl only when needed", () =>
    Effect.gen(function* () {
      const calls1: Array<string> = []

      const kind1 = yield* probeMachineKind({ platform: "darwin", release: "24.0.0" }).pipe(
        Effect.provide(
          Layer.merge(
            FileSystem.layerNoop({}),
            makeSpawner({ "/usr/sbin/ioreg -rd1 -n product": '"product-name" = <"Mac mini (2024)">' }, calls1),
          ),
        ),
      )

      assert.strictEqual(kind1, "mac-mini")
      assert.deepStrictEqual(calls1, ["/usr/sbin/ioreg -rd1 -n product"])

      const calls2: Array<string> = []

      const kind2 = yield* probeMachineKind({ platform: "darwin", release: "24.0.0" }).pipe(
        Effect.provide(
          Layer.merge(
            FileSystem.layerNoop({}),
            makeSpawner(
              {
                "/usr/sbin/ioreg -rd1 -n product": "",
                "/usr/sbin/sysctl -n hw.model": "MacBookPro18,1\n",
              },
              calls2,
            ),
          ),
        ),
      )

      assert.strictEqual(kind2, "laptop")
      assert.deepStrictEqual(calls2, ["/usr/sbin/ioreg -rd1 -n product", "/usr/sbin/sysctl -n hw.model"])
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

  it.effect("Kind.layer runs HostKind.detect once and caches the result in memory", () =>
    Effect.gen(function* () {
      let probes = 0

      const hostLayer = Layer.succeed(Kind.HostKind, {
        detect: Effect.sync((): MachineKind => {
          probes++

          return "mac-mini"
        }),
      })

      const serviceLayer = Kind.layer.pipe(Layer.provide(hostLayer))

      const [first, second] = yield* Effect.gen(function* () {
        const a = (yield* Kind.Service).kind
        const b = (yield* Kind.Service).kind

        return [a, b] as const
      }).pipe(Effect.provide(serviceLayer))

      assert.strictEqual(first, "mac-mini")
      assert.strictEqual(second, "mac-mini")
      assert.strictEqual(probes, 1)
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

      const pingA = yield* a.cli(a.raw["server.daemon"]["daemon.ping"]())
      assert.strictEqual(pingA.machineKind, "mac-mini")

      const added = yield* a.cli(
        a.raw["server.machine"]["machine.add"]({ payload: { name: "racknerd", target: "b-host" } }),
      )

      assert.strictEqual(added.kind, "cloud")

      yield* a.db.remote.addMachine({ name: "offline-box", target: "offline-host", remoteId: randomId() })

      const listed = yield* until(a.cli(a.raw["server.machine"]["machine.list"]({})), (rows) =>
        rows.some((row) => row.name === "racknerd" && row.state === "connected"),
      )

      const racknerd = listed.find((row) => row.name === "racknerd")
      const offline = listed.find((row) => row.name === "offline-box")
      assert.strictEqual(racknerd?.kind, "cloud")
      assert.isUndefined(offline?.kind)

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
