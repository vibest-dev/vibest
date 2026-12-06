import { layout, window } from "herdr"

import type { LayoutNode } from "./layout-tree.ts"

export const liveLayout = (): LayoutNode | undefined => {
  const raw = layout()

  if (!raw) return undefined

  return JSON.parse(JSON.stringify(raw))
}

export const lightsShown = (): boolean => {
  const w = window()

  return w?.platform === "macos" && !w.fullscreen
}
