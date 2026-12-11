import { checking, setShared, shared } from "herdr"

import { isUnset, type Slot, type Stored, storedOrLegacy, VIEW } from "./view-state-slots.ts"

const asked = new Set<string>()

const sharedAt = (key: string): Stored => {
  const value = shared(key)

  if (Array.isArray(value)) return value.map(String)

  return value === null || value === undefined ? null : String(value)
}

const storedAt = (key: string): Stored => {
  const stored = sharedAt(key)

  if (!isUnset(stored) || asked.has(key)) return stored

  const found = storedOrLegacy(stored, localStorage.getItem(key))

  if (checking()) return found.stored

  asked.add(key)

  if (found.adopt) setShared(key, found.stored)

  return found.stored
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
  feedSessions: kept(VIEW.feedSessions),
}

export const readRecentPlaces = (): readonly string[] => {
  const value = shared(VIEW.recentPlaces.key)
  const stored = Array.isArray(value) ? value.map(String) : value === null || value === undefined ? null : String(value)

  return VIEW.recentPlaces.parse(stored)
}

export const writeRecentPlaces = (places: readonly string[]): void => {
  setShared(VIEW.recentPlaces.key, VIEW.recentPlaces.serialize(places))
}
