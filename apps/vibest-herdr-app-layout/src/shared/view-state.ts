import { setShared, shared } from "herdr"

import type { HubView } from "./hub-data.ts"
import { type Slot, type Stored, VIEW } from "./view-state-slots.ts"

const storedAt = (key: string): Stored => {
  const value = shared(key)

  if (Array.isArray(value)) return value.map(String)

  return value === null || value === undefined ? null : String(value)
}

export interface Kept<T> {
  get(): T
  set(value: T): void
  setIfChanged(value: T): void
}

interface Known<T> {
  readonly stored: Stored
  readonly value: T
}

const kept = <T>(slot: Slot<T>): Kept<T> => {
  let known: Known<T> | null = null

  return {
    get: () => {
      const stored = storedAt(slot.key)

      if (known === null || known.stored !== stored) known = { stored, value: slot.parse(stored) }

      return known.value
    },
    set: (value) => {
      setShared(slot.key, slot.serialize(value))
    },
    setIfChanged: (value) => {
      const next = slot.serialize(value)

      if (next !== storedAt(slot.key)) setShared(slot.key, next)
    },
  }
}

export const viewState = {
  projectTabs: kept(VIEW.projectTabs),
  panels: kept(VIEW.panels),
  projectMarks: kept(VIEW.projectMarks),
  machineKinds: kept(VIEW.machineKinds),
  machineIcons: kept(VIEW.machineIcons),
  hubCounts: kept(VIEW.hubCounts),
  attention: kept(VIEW.attention),
  hub: kept(VIEW.hub),
  vibestdVersion: kept(VIEW.vibestdVersion),
  vibestUpdate: kept(VIEW.vibestUpdate),
  foldedMachines: kept(VIEW.foldedMachines),
  foldedProjects: kept(VIEW.foldedProjects),
  recentProjects: kept(VIEW.recentProjects),
  recentPlaces: kept(VIEW.recentPlaces),
}

export const hubData = (): HubView | null => {
  const stored = viewState.hub.get()

  return stored === null ? null : { ...stored, revision: stored.revision ?? 0, attention: viewState.attention.get() }
}
