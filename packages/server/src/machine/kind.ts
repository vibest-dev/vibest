import { MachineKind } from "@vibest/schema/machine"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, FileSystem, Layer, Option, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export * as Kind from "./kind.ts"

export const MACHINE_KIND_ENV = "VIBEST_MACHINE_KIND"

const PROBE_TIMEOUT = Duration.seconds(2)

const DMI_SYS_VENDOR = "/sys/class/dmi/id/sys_vendor"
const DMI_PRODUCT_NAME = "/sys/class/dmi/id/product_name"
const DMI_CHASSIS_TYPE = "/sys/class/dmi/id/chassis_type"

const PRODUCT_NAME_PATTERN = /"product-name"\s*=\s*<?"([^"]+)"/

const CLOUD_PATTERNS: ReadonlyArray<RegExp> = [
  /\bamazon\b|\baws\b|\bec2\b/i,
  /\bgoogle\b/i,
  /microsoft.*\bvirtual\b|\bvirtual machine\b|\bhyper-v\b|\bazure\b/i,
  /digitalocean/i,
  /hetzner/i,
  /vultr/i,
  /linode/i,
  /alibaba/i,
  /tencent/i,
  /oracle/i,
  /\bqemu\b/i,
  /\bkvm\b/i,
  /vmware/i,
  /virtualbox|\binnotek\b/i,
  /\bxen\b/i,
  /parallels/i,
  /openstack/i,
  /racknerd/i,
  /\bovh\b|scaleway|upcloud|cloudstack|\bbochs\b|\bbhyve\b|nutanix|proxmox|\bhvm domu\b/i,
]

const LAPTOP_CHASSIS = new Set([8, 9, 10, 11, 14, 30, 31, 32])
const DESKTOP_CHASSIS = new Set([3, 4, 5, 6, 7, 13, 15, 16, 35, 36])
const SERVER_CHASSIS = new Set([17, 23, 25, 28, 29])

const decodeMachineKind = Schema.decodeUnknownOption(MachineKind)

export interface HostProbe {
  readonly envKind?: string | undefined
  readonly platform: string
  readonly release?: string | undefined
  readonly ioregProduct?: string | undefined
  readonly hwModel?: string | undefined
  readonly sysVendor?: string | undefined
  readonly productName?: string | undefined
  readonly chassisType?: string | undefined
}

export interface RuntimeEnv {
  readonly platform: string
  readonly release: string
  readonly envKind?: string | undefined
}

export const parseEnvKind = (value: string | undefined): MachineKind | undefined => {
  if (value === undefined) return undefined
  const normalized = value.trim().toLowerCase()

  return Option.getOrUndefined(decodeMachineKind(normalized))
}

export const parseIoregProductName = (output: string): string | undefined => {
  const value = PRODUCT_NAME_PATTERN.exec(output)?.[1]?.trim()

  return value ? value : undefined
}

export const classifyDarwinModel = (model: string | undefined): MachineKind | undefined => {
  const normalized = model?.trim()

  if (!normalized) return undefined

  if (/mac\s*mini/i.test(normalized)) return "mac-mini"

  if (/mac\s*studio/i.test(normalized)) return "mac-studio"

  if (/macbook/i.test(normalized)) return "laptop"

  if (/\bimac|\bmac\s*pro/i.test(normalized)) return "desktop"

  return undefined
}

export const isWslRelease = (release: string | undefined): boolean =>
  release !== undefined && release.toLowerCase().includes("microsoft")

const isCloudDmi = (sysVendor: string | undefined, productName: string | undefined): boolean => {
  const combined = `${sysVendor ?? ""} ${productName ?? ""}`.trim()

  if (combined === "") return false

  return CLOUD_PATTERNS.some((pattern) => pattern.test(combined))
}

export const classifyChassisType = (chassisType: string | undefined): MachineKind | undefined => {
  const trimmed = chassisType?.trim()

  if (!trimmed || !/^\d+$/.test(trimmed)) return undefined
  const code = Number(trimmed)

  if (LAPTOP_CHASSIS.has(code)) return "laptop"

  if (DESKTOP_CHASSIS.has(code)) return "desktop"

  if (SERVER_CHASSIS.has(code)) return "server"

  return undefined
}

export const classifyLinux = (probe: {
  readonly release?: string | undefined
  readonly sysVendor?: string | undefined
  readonly productName?: string | undefined
  readonly chassisType?: string | undefined
}): MachineKind => {
  if (isWslRelease(probe.release)) return "linux"

  if (isCloudDmi(probe.sysVendor, probe.productName)) return "cloud"

  return classifyChassisType(probe.chassisType) ?? "server"
}

export const classifyMachineKind = (probe: HostProbe): MachineKind => {
  const overridden = parseEnvKind(probe.envKind)

  if (overridden !== undefined) return overridden

  if (probe.platform === "darwin") {
    return classifyDarwinModel(probe.ioregProduct) ?? classifyDarwinModel(probe.hwModel) ?? "server"
  }

  if (probe.platform === "linux") {
    return classifyLinux(probe)
  }

  return "server"
}

export const probeMachineKind = Effect.fn("Kind.probe")(function* (env: RuntimeEnv) {
  const overridden = parseEnvKind(env.envKind)

  if (overridden !== undefined) return overridden

  if (env.platform === "darwin") {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

    const run = (command: string, args: ReadonlyArray<string>) =>
      spawner.string(ChildProcess.make(command, args, { stdin: "ignore", stderr: "ignore" })).pipe(
        Effect.timeout(PROBE_TIMEOUT),
        Effect.orElseSucceed(() => ""),
      )

    const ioregProduct = parseIoregProductName(yield* run("/usr/sbin/ioreg", ["-rd1", "-n", "product"]))
    const fromProduct = classifyDarwinModel(ioregProduct)

    if (fromProduct !== undefined) return fromProduct

    const hwModel = (yield* run("/usr/sbin/sysctl", ["-n", "hw.model"])).trim()

    return classifyMachineKind({ platform: env.platform, ioregProduct, hwModel })
  }

  if (env.platform === "linux") {
    if (isWslRelease(env.release)) return "linux"

    const fs = yield* FileSystem.FileSystem
    const readFile = (path: string) => fs.readFileString(path).pipe(Effect.orElseSucceed(() => ""))

    const [sysVendor, productName, chassisType] = yield* Effect.all(
      [readFile(DMI_SYS_VENDOR), readFile(DMI_PRODUCT_NAME), readFile(DMI_CHASSIS_TYPE)],
      { concurrency: 3 },
    )

    return classifyMachineKind({
      platform: env.platform,
      release: env.release,
      sysVendor,
      productName,
      chassisType,
    })
  }

  return "server"
})

export class HostKind extends Context.Service<HostKind, { readonly detect: Effect.Effect<MachineKind> }>()(
  "vibest/HostKind",
) {}

export const hostKindNode = LayerNode.unbound(HostKind)

const make = Effect.gen(function* () {
  const host = yield* HostKind
  const kind = yield* host.detect

  return { kind }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/MachineKind") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [hostKindNode],
})
