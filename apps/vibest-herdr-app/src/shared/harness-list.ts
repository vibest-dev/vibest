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

const listOn = (state: WatchedState, machine: string): HarnessList | undefined =>
  state.harnesses.find((list) => list.machine === machine)

const withList = (state: WatchedState, list: HarnessList): WatchedState => ({
  ...state,
  harnesses: [...state.harnesses.filter((other) => other.machine !== list.machine), list],
})

const upsert = (harnesses: readonly VibestHarness[], next: VibestHarness): VibestHarness[] =>
  harnesses.some((h) => h.id === next.id) ? harnesses.map((h) => (h.id === next.id ? next : h)) : [...harnesses, next]

export const withoutHarnessList = (state: WatchedState, machine: string): WatchedState => ({
  ...state,
  harnesses: state.harnesses.filter((list) => list.machine !== machine),
})

export const listingHarnesses = (state: WatchedState, machine: string): WatchedState =>
  withList(state, { machine, progress: "listing", harnesses: [] })

export const harnessesListed = (state: WatchedState, machine: string, infos: readonly HarnessInfo[]): WatchedState => {
  const before = listOn(state, machine)
  const changedSinceAsked = before?.progress === "listing" ? before.harnesses : []

  return withList(state, {
    machine,
    progress: "listed",
    harnesses: changedSinceAsked.reduce(upsert, infos.map(harnessOf)),
  })
}

export const harnessListFailed = (state: WatchedState, machine: string): WatchedState =>
  listOn(state, machine)?.progress === "listing"
    ? withList(state, { machine, progress: "failed", harnesses: [] })
    : state

export const HARNESS_RETRY_MS = 30_000

export const harnessListRetried = (state: WatchedState, machine: string): WatchedState =>
  listOn(state, machine)?.progress === "failed" ? withoutHarnessList(state, machine) : state

export const harnessChanged = (state: WatchedState, machine: string, info: HarnessInfo): WatchedState => {
  const list = listOn(state, machine)

  if (list === undefined || list.progress === "failed") return state

  return withList(state, { ...list, harnesses: upsert(list.harnesses, harnessOf(info)) })
}

const reachable = (state: VibestState, machine: string): boolean =>
  machine === LOCAL || state.machines.some((m) => m.name === machine && m.state === "connected")

export const unlistedMachines = (state: WatchedState): string[] => {
  if (state.note !== "") return []

  const connected = state.machines.flatMap((m) => (m.state === "connected" ? [m.name] : []))

  return [LOCAL, ...connected].filter((machine) => listOn(state, machine) === undefined)
}

export interface HarnessView {
  readonly harnesses: readonly VibestHarness[]
  readonly loading: boolean
  readonly failed: boolean
}

export const harnessView = (state: VibestState, lists: readonly HarnessList[], machine: string): HarnessView => {
  const list = lists.find((each) => each.machine === machine)

  if (list?.progress === "listed") return { harnesses: list.harnesses, loading: false, failed: false }

  const failed =
    list?.progress === "failed" || (list === undefined && (cannotWatch(state.note) || !reachable(state, machine)))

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
