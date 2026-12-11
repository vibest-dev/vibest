import { setShared, shared } from "herdr"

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
  panelTabs: kept(VIEW.panelTabs),
  panelFiles: kept(VIEW.panelFiles),
  inspectorTab: kept(VIEW.inspectorTab),
  shownFile: kept(VIEW.shownFile),
  issuesView: kept(VIEW.issuesView),
  filesTreeOpen: kept(VIEW.filesTreeOpen),
  projectMarks: kept(VIEW.projectMarks),
  machineKinds: kept(VIEW.machineKinds),
  machineIcons: kept(VIEW.machineIcons),
  foldedMachines: kept(VIEW.foldedMachines),
  recentProjects: kept(VIEW.recentProjects),
  recentPlaces: kept(VIEW.recentPlaces),
  feedSessions: kept(VIEW.feedSessions),
}
