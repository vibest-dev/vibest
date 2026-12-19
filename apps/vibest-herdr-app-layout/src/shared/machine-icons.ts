import type { EnvironmentKind } from "@vibest/schema/environment"
import type { MachineKinds } from "@vibest/view-model/watch-state"

import { icon } from "./icon-button.ts"
import { viewState } from "./view-state.ts"

const LOCAL = "local"

export const machineKinds = (): MachineKinds => viewState.machineKinds.get()

const ICONS: Readonly<Record<EnvironmentKind, string>> = {
  server: "server",
  desktop: "monitor",
  linux: "mods/vibest-sidebar/machine-linux.svg",
  cloud: "mods/vibest-sidebar/machine-cloud.svg",
  laptop: "mods/vibest-sidebar/machine-laptop.svg",
  "mac-mini": "mods/vibest-sidebar/machine-mac-mini.svg",
  "mac-studio": "mods/vibest-sidebar/machine-mac-studio.svg",
}

export const KIND_LABELS: Readonly<Record<EnvironmentKind, string>> = {
  server: "Server",
  cloud: "Cloud VM",
  linux: "Linux/WSL",
  desktop: "Desktop",
  laptop: "Laptop",
  "mac-mini": "Mini PC",
  "mac-studio": "Workstation",
}

export const chosenKinds = (): MachineKinds => viewState.machineIcons.get()

export const chooseKind = (machine: string | null, kind: EnvironmentKind | null): void => {
  const name = machine ?? LOCAL
  const rest = Object.entries(chosenKinds()).filter(([key]) => key !== name)

  viewState.machineIcons.set(Object.fromEntries(kind ? [...rest, [name, kind]] : rest))
}

export const kindIcon = (kind: EnvironmentKind): string => icon(ICONS[kind])

export const detectedKind = (machine: string | null): EnvironmentKind => {
  const name = machine ?? LOCAL

  return machineKinds()[name] ?? (name === LOCAL ? "desktop" : "server")
}

export const machineIcon = (machine: string | null): string =>
  kindIcon(chosenKinds()[machine ?? LOCAL] ?? detectedKind(machine))
