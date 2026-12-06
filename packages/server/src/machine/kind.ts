import { MachineKind } from "@vibest/schema/machine"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Duration, Effect, FileSystem, Option, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export * as Kind from "./kind.ts"

export const MACHINE_KIND_ENV = "VIBEST_MACHINE_KIND"

const PROBE_TIMEOUT = Duration.seconds(2)

const DMI_SYS_VENDOR = "/sys/class/dmi/id/sys_vendor"
const DMI_PRODUCT_NAME = "/sys/class/dmi/id/product_name"
const DMI_CHASSIS_TYPE = "/sys/class/dmi/id/chassis_type"

const PRODUCT_NAME_PATTERN = /"product-name"\s*=\s*<?"([^"]+)"/

const VIRTUALIZATION_MARKERS: ReadonlyArray<string> = [
  "amazon ec2",
  "google compute engine",
  "virtual machine",
  "hyper-v",
  "azure",
  "digitalocean",
  "hetzner",
  "vultr",
  "linode",
  "alibaba",
  "tencent",
  "oracle cloud",
  "qemu",
  "kvm",
  "vmware",
  "virtualbox",
  "innotek",
  "xen",
  "parallels",
  "openstack",
  "racknerd",
  "ovh",
  "scaleway",
  "upcloud",
  "cloudstack",
  "bochs",
  "bhyve",
  "nutanix",
  "proxmox",
  "hvm domu",
]

const CHASSIS_KINDS: ReadonlyMap<string, MachineKind> = new Map<string, MachineKind>([
  ["3", "desktop"],
  ["4", "desktop"],
  ["5", "desktop"],
  ["6", "desktop"],
  ["7", "desktop"],
  ["8", "laptop"],
  ["9", "laptop"],
  ["10", "laptop"],
  ["11", "laptop"],
  ["13", "desktop"],
  ["14", "laptop"],
  ["15", "desktop"],
  ["16", "desktop"],
  ["17", "server"],
  ["18", "server"],
  ["19", "server"],
  ["20", "server"],
  ["21", "server"],
  ["22", "server"],
  ["23", "server"],
  ["24", "server"],
  ["28", "server"],
  ["29", "server"],
  ["30", "laptop"],
  ["31", "laptop"],
  ["32", "laptop"],
  ["35", "desktop"],
  ["36", "desktop"],
])

const decodeMachineKind = Schema.decodeUnknownOption(MachineKind)

export interface RuntimeEnv {
  readonly platform: string
  readonly release: string
  readonly envKind?: string | undefined
}

export const parseEnvKind = (value: string | undefined): MachineKind | undefined => {
  if (value === undefined) return undefined

  return Option.getOrUndefined(decodeMachineKind(value.trim().toLowerCase()))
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
  const combined = `${sysVendor ?? ""} ${productName ?? ""}`.trim().toLowerCase()

  if (combined === "") return false

  return VIRTUALIZATION_MARKERS.some((marker) => combined.includes(marker))
}

export const classifyChassisType = (chassisType: string | undefined): MachineKind | undefined => {
  const trimmed = chassisType?.trim()

  if (!trimmed) return undefined

  return CHASSIS_KINDS.get(trimmed)
}

export const classifyLinux = (probe: {
  readonly release?: string | undefined
  readonly sysVendor?: string | undefined
  readonly productName?: string | undefined
  readonly chassisType?: string | undefined
}): MachineKind => {
  if (isWslRelease(probe.release)) return "linux"

  if (isCloudDmi(probe.sysVendor, probe.productName)) return "cloud"

  const appleModel = classifyDarwinModel(probe.productName)

  if (appleModel !== undefined) return appleModel

  return classifyChassisType(probe.chassisType) ?? "server"
}

const detectDarwin = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  const run = (command: string, args: ReadonlyArray<string>) =>
    spawner.string(ChildProcess.make(command, args, { stdin: "ignore", stderr: "ignore" })).pipe(
      Effect.timeout(PROBE_TIMEOUT),
      Effect.orElseSucceed(() => ""),
    )

  const fromProduct = classifyDarwinModel(
    parseIoregProductName(yield* run("/usr/sbin/ioreg", ["-rd1", "-n", "product"])),
  )

  if (fromProduct !== undefined) return fromProduct

  return classifyDarwinModel(yield* run("/usr/sbin/sysctl", ["-n", "hw.model"])) ?? "server"
})

const detectLinux = (release: string) =>
  Effect.gen(function* () {
    if (isWslRelease(release)) return "linux" as const

    const fs = yield* FileSystem.FileSystem
    const readFile = (path: string) => fs.readFileString(path).pipe(Effect.orElseSucceed(() => ""))

    const [sysVendor, productName, chassisType] = yield* Effect.all(
      [readFile(DMI_SYS_VENDOR), readFile(DMI_PRODUCT_NAME), readFile(DMI_CHASSIS_TYPE)],
      { concurrency: 3 },
    )

    return classifyLinux({ release, sysVendor, productName, chassisType })
  })

export const probeMachineKind = Effect.fn("Kind.probe")(function* (
  env: RuntimeEnv,
): Effect.fn.Return<MachineKind, never, FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner> {
  const overridden = parseEnvKind(env.envKind)

  if (overridden !== undefined) return overridden

  switch (env.platform) {
    case "darwin":
      return yield* detectDarwin
    case "linux":
      return yield* detectLinux(env.release)
    default:
      return "server"
  }
})

export class HostKind extends Context.Service<HostKind, { readonly kind: MachineKind }>()("vibest/HostKind") {}

export const hostKindNode = LayerNode.unbound(HostKind)
