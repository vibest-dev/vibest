import { setShared, shared } from "herdr"

import {
  anyPanelFocused,
  isRecentClose,
  type PanelFocusMap,
  parsePanelFocus,
  updatePanelFocus,
} from "./panel-focus-state.ts"
import { SIGNAL } from "./view-state-slots.ts"

const FOCUS_KEY = SIGNAL.panelFocus
const CLOSED_AT_KEY = SIGNAL.panelClosedAt

const readFocusMap = (): PanelFocusMap => parsePanelFocus(String(shared(FOCUS_KEY) ?? ""))

export const setPanelFocus = (mod: string, focused: boolean): void => {
  const current = readFocusMap()
  const { next, changed } = updatePanelFocus(current, mod, focused)

  if (!changed) return

  setShared(FOCUS_KEY, anyPanelFocused(next) ? JSON.stringify(next) : "")
}

export const isPanelFocused = (): boolean => anyPanelFocused(readFocusMap())

export const clearPanelFocus = (): void => {
  if (!isPanelFocused()) return

  setShared(FOCUS_KEY, "")
}

export const markPanelClosedNow = (): void => {
  setShared(CLOSED_AT_KEY, String(Date.now()))
}

export const recentlyClosedPanel = (windowMs = 150): boolean => {
  const raw = Number(shared(CLOSED_AT_KEY) ?? 0)

  return Number.isFinite(raw) && isRecentClose(raw, Date.now(), windowMs)
}
