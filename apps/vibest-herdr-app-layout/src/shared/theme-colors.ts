import type { Color } from "gpui-kit"
import { theme } from "herdr"

import {
  agentStatusColor,
  alertColors,
  type AlertTone,
  chosenColor,
  controlBorderColor,
  destructiveColor,
  destructiveFill,
  dialogFooterBg,
  isLight,
  pressedColor,
  pullToneColor,
  successIconColor,
  tintBg,
  warningIconColor,
} from "./chosen-color.ts"

export {
  agentStatusColor,
  alertColors,
  type AlertTone,
  controlBorderColor,
  destructiveColor,
  destructiveFill,
  dialogFooterBg,
  isLight,
  pressedColor,
  pullToneColor,
  successIconColor,
  tintBg,
  warningIconColor,
}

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
