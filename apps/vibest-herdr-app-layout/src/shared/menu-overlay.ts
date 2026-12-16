import { openOverlay, type OverlaySpec, setShared, shared } from "herdr"

import { SIGNAL } from "./view-state-slots.ts"

const OPEN_MENU_KEY = SIGNAL.openMenu

export const openMenu = (spec: OverlaySpec): void => {
  const menu = `${Date.now()}:${Math.random()}`

  setShared(OPEN_MENU_KEY, menu)
  openOverlay({ ...spec, props: { ...spec.props, menu } })
}

export const replacedMenu = (menu: string | undefined): boolean => menu !== undefined && shared(OPEN_MENU_KEY) !== menu
