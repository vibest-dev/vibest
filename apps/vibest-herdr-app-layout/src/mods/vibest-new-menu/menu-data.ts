import type { Program } from "herdr"

import { withControlNames } from "../../shared/control-name.ts"
import { harnessProblem } from "../../shared/harness-list.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import type { VibestHarness } from "../../shared/vibest-model.ts"

export type KnownAgent = Program & {
  readonly run: readonly string[]
  readonly installed: boolean
}

export interface MenuHarnessRow {
  readonly controlName: string
  readonly harness: string
  readonly label: string
  readonly icon: string
  readonly enabled: boolean
  readonly hint: string
}

export interface MenuSpaceAgentRow {
  readonly controlName: string
  readonly key: string
  readonly label: string
  readonly icon: string
  readonly enabled: boolean
  readonly hint: string
  readonly argv: readonly string[]
}

export const menuHarnessRows = (harnesses: readonly VibestHarness[], known: readonly Program[]): MenuHarnessRow[] => {
  let shortcut = 0

  const rows = harnesses.map((harness) => {
    const visual = harnessVisual(harness.id, known)
    const problem = harnessProblem(harness.availability)
    const enabled = problem === ""

    if (enabled) shortcut += 1

    return {
      harness: harness.id,
      label: visual.label || harness.id,
      icon: visual.icon,
      enabled,
      hint: enabled ? (shortcut <= 9 ? String(shortcut) : "") : problem,
    }
  })

  return withControlNames(
    rows,
    (row) => row.harness,
    (row) => row.label,
  )
}

export const spaceAgentRows = (known: readonly KnownAgent[], failed: boolean): MenuSpaceAgentRow[] => {
  const installed = known.filter((agent) => agent.installed)
  const chosen = failed ? installed : [...installed, ...known.filter((agent) => !agent.installed).slice(0, 2)]
  let shortcut = 0

  const rows = chosen.map((agent) => {
    if (agent.installed) shortcut += 1

    return {
      key: agent.key,
      label: agent.name,
      icon: agent.icon || harnessVisual(agent.key, []).icon,
      enabled: agent.installed,
      hint: agent.installed ? (shortcut <= 9 ? String(shortcut) : "") : "not installed",
      argv: agent.run,
    }
  })

  return withControlNames(
    rows,
    (row) => row.key,
    (row) => row.label,
  )
}

export const nextMenuHover = (
  ids: readonly string[],
  current: string | null,
  direction: "up" | "down",
): string | null => {
  if (ids.length === 0) return null

  const index = current === null ? -1 : ids.indexOf(current)

  if (index === -1) return direction === "down" ? (ids[0] ?? null) : (ids.at(-1) ?? null)

  const next = (index + (direction === "down" ? 1 : ids.length - 1)) % ids.length

  return ids[next] ?? null
}

export const MENU_MAX_HEIGHT = 540

export const menuHeight = (rowCount: number, hasMachinePicker: boolean): number => {
  const base = 14 + 24 + (hasMachinePicker ? 45 : 0)
  const list = Math.max(1, rowCount) * 31

  return Math.min(MENU_MAX_HEIGHT, base + list)
}

export const spaceMenuHeight = (rowCount: number): number => {
  const base = 14 + 31 + 28 + 11 + 93
  const list = Math.max(1, rowCount) * 31

  return Math.min(MENU_MAX_HEIGHT, base + list)
}
