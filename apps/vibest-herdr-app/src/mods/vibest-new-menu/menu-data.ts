import type { Program } from "herdr"

import type { HarnessChoice } from "../../shared/vibest-source.ts"

export interface HarnessVisual {
  readonly icon: string
  readonly tint: boolean
  readonly label: string
}

const STATIC_HARNESS_ICONS = new Map<string, HarnessVisual>([
  ["agy", { icon: "icons/antigravity.svg", tint: false, label: "Antigravity" }],
  ["antigravity", { icon: "icons/antigravity.svg", tint: false, label: "Antigravity" }],
  ["claude", { icon: "icons/claude.svg", tint: false, label: "Claude Code" }],
  ["codex", { icon: "icons/codex.svg", tint: true, label: "Codex" }],
  ["pi", { icon: "icons/pi.svg", tint: true, label: "Pi" }],
  ["opencode", { icon: "icons/opencode.svg", tint: true, label: "OpenCode" }],
  ["cursor", { icon: "icons/cursor.svg", tint: true, label: "Cursor" }],
  ["gemini", { icon: "icons/gemini.svg", tint: false, label: "Gemini" }],
  ["amp", { icon: "icons/amp.svg", tint: false, label: "Amp" }],
  ["goose", { icon: "icons/goose.svg", tint: true, label: "Goose" }],
  ["kimi", { icon: "icons/kimi.svg", tint: true, label: "Kimi" }],
])

const FALLBACK_VISUAL: HarnessVisual = { icon: "icons/agent.svg", tint: true, label: "" }

export const harnessVisual = (harness: string, known: readonly Program[]): HarnessVisual => {
  const key = harness.trim().toLowerCase()
  const matched = known.find((p) => p.key.toLowerCase() === key || p.name.toLowerCase() === key)

  if (matched?.icon) {
    return { icon: matched.icon, tint: matched.tint, label: matched.name || harness }
  }

  const preset = STATIC_HARNESS_ICONS.get(key)

  if (preset) return preset

  return { ...FALLBACK_VISUAL, label: harness }
}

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

export const menuHeight = (rowCount: number, hasMachinePicker: boolean, machinePickerExpanded: number): number => {
  const base = 10 + 31 + 24 + (hasMachinePicker ? 31 + machinePickerExpanded * 31 + 11 : 0)
  const list = Math.max(1, rowCount) * 31

  return Math.min(380, base + list)
}
