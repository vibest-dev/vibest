import { settings } from "herdr"

const HERDR_TERMINAL_SIZE = 14

const HERDR_TERMINAL_FONT = "JetBrains Mono"

export const terminalFont = (): string => String(settings().font ?? "")

export const monoFont = (): string => terminalFont() || HERDR_TERMINAL_FONT

export const terminalFontSize = (): number => Number(settings().font_size ?? HERDR_TERMINAL_SIZE)

export const TITLE = 16
export const BODY = 14
export const META = 12

export const TITLE_LINE = "24px"
export const BODY_LINE_PX = 20
export const BODY_LINE = "20px"
export const PROSE_LINE = "22px"
export const META_LINE = "16px"
