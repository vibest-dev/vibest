import type { AgentStatus } from "@vibest/schema/session"
import type { PullState } from "@vibest/state/github-pull"
import { STATUS_TONE } from "@vibest/state/vibest-model"
import type { Color } from "gpui-kit"
import { theme } from "herdr"

import { chosenColor } from "./chosen-color.ts"

const DESTRUCTIVE_LIGHT: Color = "#c10007"
const DESTRUCTIVE_DARK: Color = "#ff6467"
const TINT_LIGHT_ALPHA = "14"
const TINT_DARK_ALPHA = "29"

export const THEME_COLORS = [
  "background",
  "surface",
  "canvas",
  "chrome",
  "popover",
  "raised",
  "hover",
  "selected",
  "border",
  "input",
  "foreground",
  "muted",
  "dim",
  "accent",
  "accent_foreground",
  "solid",
  "solid_foreground",
  "selection",
  "working",
  "blocked",
  "done",
  "idle",
  "unknown",
  "ansi0",
  "ansi1",
  "ansi2",
  "ansi3",
  "ansi4",
  "ansi5",
  "ansi6",
  "ansi7",
  "ansi8",
  "ansi9",
  "ansi10",
  "ansi11",
  "ansi12",
  "ansi13",
  "ansi14",
  "ansi15",
] as const

export type Theme = { readonly [K in (typeof THEME_COLORS)[number]]: Color } & {
  readonly [key: `issue_${string}`]: Color | undefined
}

export const isTheme = (colors: { readonly [key: string]: Color }): colors is Theme =>
  THEME_COLORS.every((key) => colors[key] !== undefined)

export const isLight = (t: Theme): boolean => Number.parseInt(t.background.slice(1, 3), 16) > 127

export const destructiveColor = (t: Theme): Color => (isLight(t) ? DESTRUCTIVE_LIGHT : DESTRUCTIVE_DARK)

export const tintBg = (t: Theme, hex: Color): Color => {
  const base = hex.length >= 7 ? hex.slice(0, 7) : hex

  return `${base}${isLight(t) ? TINT_LIGHT_ALPHA : TINT_DARK_ALPHA}`
}

export const agentStatusColor = (t: Theme, status: AgentStatus): Color =>
  status === "error" ? destructiveColor(t) : t[STATUS_TONE[status]]

export const pullToneColor = (t: Theme, state: PullState): Color =>
  ({ open: t.done, draft: t.muted, merged: t.ansi5, closed: destructiveColor(t) })[state]

export const hoverOnGround = (t: Theme): Color => `${t.foreground}0f`

const isColor = (value: string): value is Color => value.startsWith("#")

export const themeColors = (): Theme => {
  const colors: { [key: string]: Color } = {}

  for (const [key, value] of Object.entries(theme())) {
    if (isColor(value)) colors[key] = value
  }

  for (const key of THEME_COLORS) colors[key] ??= colors["foreground"] ?? "#808080"

  if (!isTheme(colors)) throw new Error("unreachable: every theme color was filled")

  return { ...colors, selected: chosenColor(colors.background, colors.selected, isLight(colors)) }
}
