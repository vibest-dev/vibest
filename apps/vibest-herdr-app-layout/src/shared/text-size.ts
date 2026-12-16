import { settings } from "herdr"

const HERDR_TERMINAL_SIZE = 14

export const terminalFont = (): string => String(settings().font ?? "")

export const terminalFontSize = (): number => Number(settings().font_size ?? HERDR_TERMINAL_SIZE)

export const TITLE = 16
export const SECTION = 13
export const BODY = 14
export const META = 12
