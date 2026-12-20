import { settings } from "herdr"

const HERDR_TERMINAL_SIZE = 14

const HERDR_TERMINAL_FONT = "JetBrains Mono"

export const terminalFont = (): string => String(settings().font ?? "")

export const monoFont = (): string => terminalFont() || HERDR_TERMINAL_FONT

export const terminalFontSize = (): number => Number(settings().font_size ?? HERDR_TERMINAL_SIZE)

export const TITLE = 18
export const SECTION = 13
export const BODY = 14
export const META = 12
