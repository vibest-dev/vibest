import { exec } from "herdr"

import { icon } from "./icon-button.ts"
import { type MachineKind, machineKind, PROBE } from "./machine-kind.ts"
import { LOCAL } from "./vibest-model.ts"
import type { MachineKinds } from "./view-state-slots.ts"
import { viewState } from "./view-state.ts"

export const machineKinds = (): MachineKinds => viewState.machineKinds.get()

export const publishKinds = (kinds: MachineKinds): void => {
  viewState.machineKinds.set(kinds)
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

export const chosenKinds = (): MachineKinds => viewState.machineIcons.get()

export const chooseKind = (machine: string | null, kind: MachineKind | null): void => {
  const name = machine ?? LOCAL
  const rest = Object.entries(chosenKinds()).filter(([key]) => key !== name)

  viewState.machineIcons.set(Object.fromEntries(kind ? [...rest, [name, kind]] : rest))
}

export const kindIcon = (kind: MachineKind): string => icon(ICONS[kind])

export const detectedKind = (machine: string | null): MachineKind => {
  const name = machine ?? LOCAL

  return machineKinds()[name] ?? (name === LOCAL ? "desktop" : "server")
}

export const machineIcon = (machine: string | null): string =>
  kindIcon(chosenKinds()[machine ?? LOCAL] ?? detectedKind(machine))
