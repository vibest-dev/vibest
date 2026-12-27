import { openOverlay, run, setShared, shared } from "herdr"

import { SIGNAL } from "./view-state-slots.ts"

const SWITCHER_HEIGHT = 240

export const switcherSteps = (): number => Number(shared(SIGNAL.switcherSteps) ?? 0) || 0

export const stepSwitcher = (by: number): void => setShared(SIGNAL.switcherSteps, String(switcherSteps() + by))

export const openSwitcher = (by: number): void => {
  openOverlay({
    mod: "vibest-switcher",
    kind: "window",
    frame: "none",
    width: 1,
    height: SWITCHER_HEIGHT,
    props: { back: by < 0 },
  })
}

export const SWITCHER_CLOSED = "switcher-closed:"

export const switcherClosed = (place: string | null): void => {
  run(`vibest-sidebar.${SWITCHER_CLOSED}${place ?? ""}`)
}
