import { exec, setShared, shared } from "herdr"

import { icon } from "./icon-button.ts"
import { type MachineKind, machineKind, PROBE } from "./machine-kind.ts"
import { LOCAL } from "./vibest-model.ts"

const KINDS = "vibest.machine-kinds"

type Kinds = Readonly<Record<string, MachineKind>>

const noKinds: Kinds = {}
const read = { raw: "", kinds: noKinds }

export const machineKinds = (): Kinds => {
  const raw = String(shared(KINDS) ?? "")

  if (raw !== read.raw) {
    read.raw = raw
    read.kinds = raw === "" ? {} : JSON.parse(raw)
  }

  return read.kinds
}

export const publishKinds = (kinds: Kinds): void => {
  setShared(KINDS, JSON.stringify(kinds))
}

export const probeMachine = async (machine: string): Promise<MachineKind | null> => {
  const ran = await exec(
    "sh",
    ["-c", PROBE],
    machine === LOCAL ? { timeout: 10_000 } : { on: machine, timeout: 30_000 },
  )

  return ran.code === 0 ? machineKind(ran.stdout) : null
}

const ICONS: Readonly<Record<MachineKind, string>> = {
  server: "server",
  desktop: "monitor",
  linux: "terminal",
  cloud: "mods/vibest-projects/machine-cloud.svg",
  laptop: "mods/vibest-projects/machine-laptop.svg",
  "mac-mini": "mods/vibest-projects/machine-mac-mini.svg",
  "mac-studio": "mods/vibest-projects/machine-mac-studio.svg",
}

export const machineIcon = (machine: string | null): string => {
  const name = machine ?? LOCAL

  return icon(ICONS[machineKinds()[name] ?? (name === LOCAL ? "desktop" : "server")])
}
