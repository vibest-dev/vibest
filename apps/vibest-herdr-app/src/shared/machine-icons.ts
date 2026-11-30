import { exec, setShared, shared } from "herdr"

import { icon } from "./icon-button.ts"
import { type MachineKind, machineKind, PROBE } from "./machine-kind.ts"
import { LOCAL } from "./vibest-model.ts"

const KINDS = "vibest.machine-kinds"
const CHOSEN = "vibest.machine-icons"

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
  linux: "mods/vibest-projects/machine-linux.svg",
  cloud: "mods/vibest-projects/machine-cloud.svg",
  laptop: "mods/vibest-projects/machine-laptop.svg",
  "mac-mini": "mods/vibest-projects/machine-mac-mini.svg",
  "mac-studio": "mods/vibest-projects/machine-mac-studio.svg",
}

export const KIND_LABELS: Readonly<Record<MachineKind, string>> = {
  server: "Server",
  cloud: "Cloud VM",
  linux: "Linux/WSL",
  desktop: "Desktop",
  laptop: "Laptop",
  "mac-mini": "Mini PC",
  "mac-studio": "Workstation",
}

const chosenRead = { raw: "", kinds: noKinds }

export const chosenKinds = (): Kinds => {
  const raw = String(shared(CHOSEN) ?? "")

  if (raw !== chosenRead.raw) {
    chosenRead.raw = raw
    chosenRead.kinds = raw === "" ? {} : JSON.parse(raw)
  }

  return chosenRead.kinds
}

export const restoreChosenKinds = (): void => {
  setShared(CHOSEN, localStorage.getItem(CHOSEN) ?? "")
}

export const chooseKind = (machine: string | null, kind: MachineKind | null): void => {
  const name = machine ?? LOCAL
  const rest = Object.entries(chosenKinds()).filter(([key]) => key !== name)
  const raw = JSON.stringify(Object.fromEntries(kind ? [...rest, [name, kind]] : rest))

  localStorage.setItem(CHOSEN, raw)
  setShared(CHOSEN, raw)
}

export const kindIcon = (kind: MachineKind): string => icon(ICONS[kind])

export const detectedKind = (machine: string | null): MachineKind => {
  const name = machine ?? LOCAL

  return machineKinds()[name] ?? (name === LOCAL ? "desktop" : "server")
}

export const machineIcon = (machine: string | null): string =>
  kindIcon(chosenKinds()[machine ?? LOCAL] ?? detectedKind(machine))
