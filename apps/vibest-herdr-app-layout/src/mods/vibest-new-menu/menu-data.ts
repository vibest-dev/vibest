import { agentRows, harnessRows } from "@vibest/state/start"
import type { VibestHarness } from "@vibest/state/vibest-model"
import type { Program } from "herdr"

import { withControlNames } from "../../shared/control-name.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import type { ThingId } from "../../shared/icons.ts"
import { MENU_PAD, MENU_ROW_H } from "../../shared/tokens.ts"

export type KnownAgent = Program & {
  readonly run: readonly string[]
  readonly installed: boolean
}

export interface MenuHarnessRow {
  readonly controlName: string
  readonly harness: string
  readonly label: string
  readonly icon: ThingId
  readonly picture?: string
  readonly enabled: boolean
  readonly hint: string
}

export interface MenuSpaceAgentRow {
  readonly controlName: string
  readonly key: string
  readonly label: string
  readonly icon: ThingId
  readonly picture?: string
  readonly enabled: boolean
  readonly hint: string
  readonly argv: readonly string[]
}

export const menuHarnessRows = (harnesses: readonly VibestHarness[], known: readonly Program[]): MenuHarnessRow[] => {
  const rows = harnessRows(harnesses).map((row) => {
    const visual = harnessVisual(row.harness, known)

    return { ...row, label: visual.label || row.harness, icon: visual.icon, picture: visual.picture }
  })

  return withControlNames(rows, (row) => row.label)
}

export const spaceAgentRows = (known: readonly KnownAgent[], failed: boolean): MenuSpaceAgentRow[] => {
  const rows = agentRows(known, failed).map(({ agent, enabled, hint }) => {
    const visual = harnessVisual(agent.key, [agent])

    return {
      key: agent.key,
      label: agent.name,
      icon: visual.icon,
      picture: visual.picture,
      enabled,
      hint,
      argv: agent.run,
    }
  })

  return withControlNames(rows, (row) => row.label)
}

export const MENU_MAX_HEIGHT = 540

const MENU_FRAME = 2 * MENU_PAD + 4
const HEADING = 24
const SEPARATOR = 9
const MACHINE_BAR = 34
const SPACE_ACTIONS = 1
const WORKTREE_ACTIONS = 2

const listHeight = (rowCount: number): number => Math.max(1, rowCount) * MENU_ROW_H

export interface MenuLayout {
  readonly hasMachinePicker: boolean
  readonly showTerminal: boolean
  readonly showHeading: boolean
  readonly showTask: boolean
}

export const menuHeight = (
  rowCount: number,
  { hasMachinePicker, showTerminal, showHeading, showTask }: MenuLayout,
): number => {
  const actions = (showTerminal ? 1 : 0) + (showTask ? 1 : 0)

  const base =
    MENU_FRAME +
    (hasMachinePicker ? MACHINE_BAR + SEPARATOR : 0) +
    (showHeading ? HEADING : 0) +
    (showTask ? SEPARATOR : 0) +
    actions * MENU_ROW_H

  return Math.min(MENU_MAX_HEIGHT, base + listHeight(rowCount))
}

export const spaceMenuHeight = (rowCount: number, git: boolean): number => {
  const actions = SPACE_ACTIONS + (git ? WORKTREE_ACTIONS : 0)
  const base = MENU_FRAME + MENU_ROW_H + HEADING + SEPARATOR + actions * MENU_ROW_H

  return Math.min(MENU_MAX_HEIGHT, base + listHeight(rowCount))
}
