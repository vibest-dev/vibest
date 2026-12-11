import { openOverlay, setShared, shared } from "herdr"

import { SIGNAL } from "./view-state-slots.ts"

const SWITCHER_HEIGHT = 240

export const switcherSteps = (): number => Number(shared(SIGNAL.switcherSteps) ?? 0) || 0

export const switchProjects = (by: number, onProject: boolean): void => {
  if (shared(SIGNAL.switcherOpen)) {
    setShared(SIGNAL.switcherSteps, String(switcherSteps() + by))

    return
  }

  setShared(SIGNAL.switcherOpen, "1")
  openOverlay({
    mod: "vibest-switcher",
    kind: "dialog",
    frame: "none",
    width: 1,
    height: SWITCHER_HEIGHT,
    props: { onProject, back: by < 0 },
  })
}

export const switcherClosed = (projectKey: string | null): void => {
  setShared(SIGNAL.switcherOpen, null)

  if (projectKey !== null) setShared(SIGNAL.projectSwitch, projectKey)
}

export const takeProjectSwitch = (): string | null => {
  const key = shared(SIGNAL.projectSwitch)

  if (!key) return null

  setShared(SIGNAL.projectSwitch, null)

  return String(key)
}
