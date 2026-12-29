import type { AgentStatus } from "@vibest/schema/session"
import type { PullState } from "@vibest/state/github-pull"
import { STATUS_TONE } from "@vibest/state/vibest-model"
import type { Color } from "gpui-kit"

const DESTRUCTIVE_LIGHT: Color = "#c10007"
const DESTRUCTIVE_DARK: Color = "#ff6467"
const TINT_LIGHT_ALPHA = "14"
const TINT_DARK_ALPHA = "29"

export interface ColorPalette {
  readonly background: Color
  readonly muted: Color
  readonly working: Color
  readonly blocked: Color
  readonly done: Color
  readonly idle: Color
  readonly unknown: Color
  readonly ansi5: Color
}

export const isLight = (t: Pick<ColorPalette, "background">): boolean =>
  Number.parseInt(t.background.slice(1, 3), 16) > 127

export const chosenColor = (background: Color, selected: Color, light: boolean): Color => {
  if (selected.toLowerCase() !== background.toLowerCase()) return selected

  return light ? "#0000000f" : "#ffffff14"
}

export const destructiveColor = (t: Pick<ColorPalette, "background">): Color =>
  isLight(t) ? DESTRUCTIVE_LIGHT : DESTRUCTIVE_DARK

export const tintBg = (t: Pick<ColorPalette, "background">, hex: Color): Color => {
  const body = hex.startsWith("#") ? hex.slice(1, 7) : hex.slice(0, 6)

  return `#${body}${isLight(t) ? TINT_LIGHT_ALPHA : TINT_DARK_ALPHA}`
}

export const agentStatusColor = (t: ColorPalette, status: AgentStatus): Color =>
  status === "error" ? destructiveColor(t) : t[STATUS_TONE[status]]

export const pullToneColor = (t: ColorPalette, state: PullState): Color =>
  ({ open: t.done, draft: t.muted, merged: t.ansi5, closed: destructiveColor(t) })[state]
