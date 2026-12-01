import type { Program } from "herdr"

import { harnessVisual } from "../../shared/harness-visual.ts"
import type { HarnessChoice } from "../../shared/vibest-source.ts"

export interface MenuHarnessRow {
  readonly harness: string
  readonly label: string
  readonly icon: string
  readonly tint: boolean
  readonly enabled: boolean
  readonly hint: string
}

export const menuHarnessRows = (choices: readonly HarnessChoice[], known: readonly Program[]): MenuHarnessRow[] => {
  let shortcut = 0

  return choices.map((choice) => {
    const visual = harnessVisual(choice.harness, known)
    const enabled = choice.problem === null

    if (enabled) shortcut += 1

    return {
      harness: choice.harness,
      label: visual.label || choice.harness,
      icon: visual.icon,
      tint: visual.tint,
      enabled,
      hint: enabled ? (shortcut <= 9 ? String(shortcut) : "") : choice.problem || "unavailable",
    }
  })
}

export const MENU_MAX_HEIGHT = 540

export const menuHeight = (rowCount: number, hasMachinePicker: boolean): number => {
  const base = 14 + 31 + 28 + (hasMachinePicker ? 45 : 0)
  const list = Math.max(1, rowCount) * 31

  return Math.min(MENU_MAX_HEIGHT, base + list)
}
