import { closeOverlay, openOverlay, type OverlaySpec, setShared, shared } from "herdr"

import { SIGNAL } from "./view-state-slots.ts"

const OPEN_MENU_KEY = SIGNAL.openMenu

export const openMenu = (spec: OverlaySpec): void => {
  const open = shared(OPEN_MENU_KEY)

  if (open) closeOverlay(String(open))

  setShared(OPEN_MENU_KEY, openOverlay(spec))
}
