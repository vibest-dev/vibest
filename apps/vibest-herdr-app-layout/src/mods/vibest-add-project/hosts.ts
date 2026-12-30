import type { HostOption } from "@vibest/state/folder-chooser"
import { nextMenuHover } from "@vibest/state/start"

export type HostMenuKeyAction =
  | { readonly kind: "ignore" }
  | { readonly kind: "consume" }
  | { readonly kind: "close"; readonly focusTrigger: boolean }
  | { readonly kind: "mark"; readonly hostId: string }
  | { readonly kind: "pick"; readonly host: HostOption }

interface MenuKeyInput {
  readonly key: string
  readonly modifiers: { readonly control: boolean; readonly platform: boolean; readonly alt: boolean }
}

const hostRank = (host: HostOption): number => (host.isLocal ? 0 : host.offline === null ? 1 : 2)

const compareName = (a: string, b: string): number => {
  const lower = a.toLowerCase().localeCompare(b.toLowerCase())

  return lower !== 0 ? lower : a.localeCompare(b)
}

export const orderHosts = (hosts: readonly HostOption[]): HostOption[] =>
  [...hosts].sort((a, b) => hostRank(a) - hostRank(b) || compareName(a.label, b.label))

export const reachableHostIds = (hosts: readonly HostOption[]): string[] =>
  hosts.flatMap((host) => (host.offline === null ? [host.environmentId] : []))

export const initialHostMark = (hosts: readonly HostOption[], selectedHostId: string): string | null => {
  const reachable = hosts.filter((host) => host.offline === null)

  if (reachable.some((host) => host.environmentId === selectedHostId)) return selectedHostId

  return reachable[0]?.environmentId ?? null
}

export const stepHostMark = (
  hosts: readonly HostOption[],
  current: string | null,
  direction: "up" | "down",
): string | null => nextMenuHover(reachableHostIds(hosts), current, direction)

export const edgeHostMark = (hosts: readonly HostOption[], first: boolean): string | null => {
  const ids = reachableHostIds(hosts)

  if (ids.length === 0) return null

  return first ? (ids[0] ?? null) : (ids.at(-1) ?? null)
}

export const hostIndex = (hosts: readonly HostOption[], hostId: string | null): number =>
  hostId === null ? -1 : hosts.findIndex((host) => host.environmentId === hostId)

export const hostMenuKeyAction = (
  hosts: readonly HostOption[],
  currentMark: string | null,
  event: MenuKeyInput,
): HostMenuKeyAction => {
  if (event.key === "escape") return { kind: "close", focusTrigger: true }

  if (event.key === "tab") return { kind: "close", focusTrigger: false }

  if (event.modifiers.control || event.modifiers.platform || event.modifiers.alt) return { kind: "ignore" }

  if (event.key === "down" || event.key === "up") {
    const next = stepHostMark(hosts, currentMark, event.key)

    return next === null ? { kind: "consume" } : { kind: "mark", hostId: next }
  }

  if (event.key === "home" || event.key === "end") {
    const next = edgeHostMark(hosts, event.key === "home")

    return next === null ? { kind: "consume" } : { kind: "mark", hostId: next }
  }

  if (event.key === "enter" || event.key === "space") {
    const host = hosts.find((entry) => entry.environmentId === currentMark && entry.offline === null)

    return host ? { kind: "pick", host } : { kind: "close", focusTrigger: false }
  }

  return { kind: "consume" }
}
