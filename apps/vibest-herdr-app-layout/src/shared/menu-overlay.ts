import { openOverlay, type OverlaySpec, setShared, shared } from "herdr"

import { SIGNAL } from "./view-state-slots.ts"

const OPEN_MENU_KEY = SIGNAL.openMenu
const HERDR_MENU = "menu"

export const openMenu = ({ at = "pointer", ...spec }: OverlaySpec): void => {
  const menu = `${spec.mod}:${Date.now()}:${Math.random()}`

  setShared(OPEN_MENU_KEY, menu)
  openOverlay({
    ...spec,
    at: at === "pointer" ? window.mouse_position() : at,
    props: { ...spec.props, menu },
  })
}

export const replacedMenu = (menu: string | undefined): boolean => menu !== undefined && shared(OPEN_MENU_KEY) !== menu

export const menuOpen = (): boolean => Boolean(shared(OPEN_MENU_KEY))

export const endMenu = (): void => {
  if (menuOpen()) setShared(OPEN_MENU_KEY, null)
}

export const menuClosed = (menu: string | undefined): void => {
  if (shared(OPEN_MENU_KEY) === menu) endMenu()
}

export const endClickedMenu = (): void => {
  if (String(shared(OPEN_MENU_KEY)).startsWith(`${HERDR_MENU}:`)) endMenu()
}
