import type { HarnessInfo } from "@vibest/schema/session"

import {
  cannotWatch,
  type HarnessAvailability,
  type HarnessList,
  LOCAL,
  type VibestHarness,
  type VibestState,
  type WatchedState,
} from "./vibest-model.ts"

const harnessOf = (info: HarnessInfo): VibestHarness => ({ id: info.harnessId, availability: info.status.type })

const upsert = (harnesses: readonly VibestHarness[], next: VibestHarness): VibestHarness[] =>
  harnesses.some((h) => h.id === next.id) ? harnesses.map((h) => (h.id === next.id ? next : h)) : [...harnesses, next]

export const withoutHarnessList = (state: WatchedState, machine: string): WatchedState => ({
  ...state,
  harnesses: state.harnesses.filter((list) => list.machine !== machine),
})

export const harnessesConnected = (
  state: WatchedState,
  machine: string,
  infos: readonly HarnessInfo[],
): WatchedState => ({
  ...state,
  harnesses: [
    ...state.harnesses.filter((list) => list.machine !== machine),
    { machine, harnesses: infos.map(harnessOf) },
  ],
})

export const harnessChanged = (state: WatchedState, machine: string, info: HarnessInfo): WatchedState => ({
  ...state,
  harnesses: state.harnesses.map((list) =>
    list.machine === machine ? { ...list, harnesses: upsert(list.harnesses, harnessOf(info)) } : list,
  ),
})

const reachable = (state: VibestState, machine: string): boolean =>
  machine === LOCAL || state.machines.some((m) => m.name === machine && m.status === "connected")

export interface HarnessView {
  readonly harnesses: readonly VibestHarness[]
  readonly loading: boolean
  readonly failed: boolean
}

export const harnessView = (state: VibestState, lists: readonly HarnessList[], machine: string): HarnessView => {
  const list = lists.find((each) => each.machine === machine)

  if (list !== undefined) return { harnesses: list.harnesses, loading: false, failed: false }

  const failed = cannotWatch(state.note) || !reachable(state, machine)

  return { harnesses: [], loading: !failed, failed }
}

const PROBLEMS: Readonly<Record<HarnessAvailability, string>> = {
  available: "",
  missing: "Not installed",
  outdated: "Needs an update",
  setup: "Needs setup",
  plugin: "Plugin isn't working",
}

export const harnessProblem = (availability: HarnessAvailability): string => PROBLEMS[availability]
