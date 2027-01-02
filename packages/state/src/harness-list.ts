import type { HarnessInfo } from "@vibest/schema/session"

import {
  cannotWatch,
  type HarnessAvailability,
  type HarnessList,
  type VibestHarness,
  type VibestState,
  type WatchedState,
} from "./vibest-model.ts"

const fixOf = (status: HarnessInfo["status"]) => {
  if (status.type === "outdated") return status.update

  return status.type === "setup" ? status.setup : undefined
}

const harnessOf = (info: HarnessInfo): VibestHarness => {
  const fix = fixOf(info.status)
  const { switchModel, editMessages } = info

  return {
    id: info.harnessId,
    availability: info.status.type,
    ...(fix !== undefined && { fix }),
    ...(switchModel != null && { switchModel }),
    ...(editMessages === true && { editMessages }),
  }
}

const upsert = (harnesses: readonly VibestHarness[], next: VibestHarness): VibestHarness[] =>
  harnesses.some((h) => h.id === next.id) ? harnesses.map((h) => (h.id === next.id ? next : h)) : [...harnesses, next]

export const withoutHarnessList = (state: WatchedState, environmentId: string): WatchedState => ({
  ...state,
  harnesses: state.harnesses.filter((list) => list.environmentId !== environmentId),
})

export const harnessesConnected = (
  state: WatchedState,
  environmentId: string,
  infos: readonly HarnessInfo[],
): WatchedState => ({
  ...state,
  harnesses: [
    ...state.harnesses.filter((list) => list.environmentId !== environmentId),
    { environmentId, harnesses: infos.map(harnessOf) },
  ],
})

export const harnessChanged = (state: WatchedState, environmentId: string, info: HarnessInfo): WatchedState => ({
  ...state,
  harnesses: state.harnesses.map((list) =>
    list.environmentId === environmentId ? { ...list, harnesses: upsert(list.harnesses, harnessOf(info)) } : list,
  ),
})

const reachable = (state: VibestState, environmentId: string): boolean =>
  environmentId === state.localEnvironmentId ||
  state.environments.some((m) => m.environmentId === environmentId && m.status === "connected")

export interface HarnessView {
  readonly harnesses: readonly VibestHarness[]
  readonly loading: boolean
  readonly failed: boolean
}

export const harnessView = (state: VibestState, lists: readonly HarnessList[], environmentId: string): HarnessView => {
  const list = lists.find((each) => each.environmentId === environmentId)

  if (list !== undefined) return { harnesses: list.harnesses, loading: false, failed: false }

  const failed = cannotWatch(state.note) || !reachable(state, environmentId)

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

const FIXES: Partial<Record<HarnessAvailability, string>> = { outdated: "Update", setup: "Set up" }

export const harnessFixLabel = (harness: VibestHarness): string | undefined =>
  harness.fix === undefined ? undefined : FIXES[harness.availability]
