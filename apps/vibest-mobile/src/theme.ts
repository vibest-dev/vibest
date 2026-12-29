import { createContext, createElement, type ReactNode, useContext, useMemo } from "react"
import { useColorScheme } from "react-native"

import { palette, type } from "./palette"
import { GLASS, IOS } from "./platform.ts"
import type { Palette, Tone } from "./theme-types.ts"

export { type }

export const inlineCode = { fontFamily: type.code.fontFamily, fontSize: type.code.fontSize }

export type { Tone }

export type ToneName = "needs-you" | "working" | "done" | "error" | "idle"

export interface Theme extends Palette {
  readonly dark: boolean
  readonly tones: Readonly<Record<ToneName, Tone>>
  readonly added: Tone
  readonly removed: Tone
  readonly warning: Tone["text"]
  readonly success: Tone["text"]
  readonly info: Tone["text"]
  readonly destructive: Tone["text"]
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const

export const radius = {
  tile: IOS ? 9 : 12,
  control: IOS ? 12 : 12,
  group: GLASS ? 26 : IOS ? 12 : 20,
  bubble: 20,
  pill: 999,
} as const

export const motion = { quick: 120, enter: 220, exit: 160 } as const

export const READABLE_WIDTH = 720

const ORANGE = {
  light: { text: "#b34700", mark: "#f08c00", fill: "rgba(240,140,0,0.14)" },
  dark: { text: "#ffb340", mark: "#ff9f0a", fill: "rgba(255,159,10,0.2)" },
}

const BLUE = {
  light: { text: "#1a56db", mark: "#2b7fff", fill: "rgba(43,127,255,0.12)" },
  dark: { text: "#6cb0ff", mark: "#3d8bff", fill: "rgba(61,139,255,0.22)" },
}

const GREEN = {
  light: { text: "#00704e", mark: "#00a86b", fill: "rgba(0,168,107,0.13)" },
  dark: { text: "#34d399", mark: "#10b981", fill: "rgba(16,185,129,0.2)" },
}

const RED = {
  light: { text: "#c10007", mark: "#fb2c36", fill: "rgba(251,44,54,0.11)" },
  dark: { text: "#ff7b7e", mark: "#ff4d55", fill: "rgba(255,77,85,0.2)" },
}

export const makeTheme = (dark: boolean): Theme => {
  const base = palette(dark)
  const shade = dark ? "dark" : "light"

  return {
    ...base,
    dark,
    tones: {
      "needs-you": ORANGE[shade],
      working: BLUE[shade],
      done: GREEN[shade],
      error: RED[shade],
      idle: { text: base.mutedForeground, mark: base.faint, fill: base.fill },
    },
    added: GREEN[shade],
    removed: RED[shade],
    warning: ORANGE[shade].text,
    success: GREEN[shade].text,
    info: BLUE[shade].text,
    destructive: RED[shade].text,
  }
}

const ThemeContext = createContext<Theme>(makeTheme(false))

export const useTheme = (): Theme => useContext(ThemeContext)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const dark = useColorScheme() === "dark"
  const value = useMemo(() => makeTheme(dark), [dark])

  return createElement(ThemeContext.Provider, { value }, children)
}
