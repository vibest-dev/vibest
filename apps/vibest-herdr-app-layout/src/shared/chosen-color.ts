import type { AgentStatus } from "@vibest/schema/session"
import type { PullState } from "@vibest/state/github-pull"
import { STATUS_TONE } from "@vibest/state/vibest-model"
import type { Color } from "gpui-kit"

const DESTRUCTIVE_LIGHT: Color = "#c10007"
const DESTRUCTIVE_DARK: Color = "#ff6467"
const DESTRUCTIVE_FILL_LIGHT: Color = "#fb2c36"
const DESTRUCTIVE_FILL_DARK: Color = "#fb414a"
const WARNING_ICON: Color = "#fe9a00"
const SUCCESS_ICON: Color = "#00bc7d"
const PRESSED_LIGHT: Color = "#00000010"
const PRESSED_DARK: Color = "#ffffff0d"
const CONTROL_BORDER_LIGHT: Color = "#8f8f8f"
const CONTROL_BORDER_DARK: Color = "#737373"
const TINT_LIGHT_ALPHA = "14"
const TINT_DARK_ALPHA = "29"
const ALERT_BORDER_ALPHA = "52"
const ALERT_FILL_ALPHA = "0a"
const ALERT_DARK_DEFAULT_FILL: Color = "#ffffff06"
const DIALOG_FOOTER_BG_LIGHT: Color = "#00000007"
const DIALOG_FOOTER_BG_DARK: Color = "#ffffff07"
const CLEAR_COLOR: Color = "#00000000"

export type AlertTone = "default" | "warning" | "error"

export interface AlertColors {
  readonly border: Color
  readonly bg: Color
}

export interface ColorPalette {
  readonly background: Color
  readonly border: Color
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

export const destructiveFill = (t: Pick<ColorPalette, "background">): Color =>
  isLight(t) ? DESTRUCTIVE_FILL_LIGHT : DESTRUCTIVE_FILL_DARK

export const warningIconColor = (): Color => WARNING_ICON

export const successIconColor = (): Color => SUCCESS_ICON

export const pressedColor = (t: Pick<ColorPalette, "background">): Color => (isLight(t) ? PRESSED_LIGHT : PRESSED_DARK)

export const controlBorderColor = (t: Pick<ColorPalette, "background">): Color =>
  isLight(t) ? CONTROL_BORDER_LIGHT : CONTROL_BORDER_DARK

export const dialogFooterBg = (t: Pick<ColorPalette, "background">): Color =>
  isLight(t) ? DIALOG_FOOTER_BG_LIGHT : DIALOG_FOOTER_BG_DARK

const withAlphaHex = (hex: Color, alpha: string): Color => {
  const body = hex.startsWith("#") ? hex.slice(1, 7) : hex.slice(0, 6)

  return `#${body}${alpha}`
}

export const tintBg = (t: Pick<ColorPalette, "background">, hex: Color): Color =>
  withAlphaHex(hex, isLight(t) ? TINT_LIGHT_ALPHA : TINT_DARK_ALPHA)

export const alertColors = (t: Pick<ColorPalette, "background" | "border">, tone: AlertTone): AlertColors => {
  if (tone === "warning")
    return { border: withAlphaHex(WARNING_ICON, ALERT_BORDER_ALPHA), bg: withAlphaHex(WARNING_ICON, ALERT_FILL_ALPHA) }

  if (tone === "error") {
    const red = destructiveFill(t)

    return { border: withAlphaHex(red, ALERT_BORDER_ALPHA), bg: withAlphaHex(red, ALERT_FILL_ALPHA) }
  }

  return { border: t.border, bg: isLight(t) ? CLEAR_COLOR : ALERT_DARK_DEFAULT_FILL }
}

export const agentStatusColor = (t: ColorPalette, status: AgentStatus): Color =>
  status === "error" ? destructiveColor(t) : t[STATUS_TONE[status]]

export const pullToneColor = (t: ColorPalette, state: PullState): Color =>
  ({ open: t.done, draft: t.muted, merged: t.ansi5, closed: destructiveColor(t) })[state]
