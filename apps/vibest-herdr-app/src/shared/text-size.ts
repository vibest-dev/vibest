import { settings } from "herdr"

const HERDR_TERMINAL_SIZE = 14

export const terminalFont = (): string => String(settings().font_family ?? "").trim()

export const terminalFontSize = (): number => Number(settings().font_size ?? HERDR_TERMINAL_SIZE)

export const TEXT = (): number => 14

export const SMALL = (): number => 12
