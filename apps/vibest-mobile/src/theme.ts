import { createContext, createElement, useContext, type ReactNode } from "react"
import { useColorScheme } from "react-native"

export interface Theme {
  readonly dark: boolean
  readonly background: string
  readonly foreground: string
  readonly muted: string
  readonly mutedForeground: string
  readonly border: string
  readonly card: string
  readonly primary: string
  readonly primaryForeground: string
  readonly warning: string
  readonly success: string
  readonly info: string
  readonly destructive: string
}

const light: Theme = {
  dark: false,
  background: "#ffffff",
  foreground: "#262626",
  muted: "#f5f5f5",
  mutedForeground: "#737373",
  border: "rgba(0,0,0,0.08)",
  card: "#ffffff",
  primary: "#262626",
  primaryForeground: "#fafafa",
  warning: "#d97706",
  success: "#047857",
  info: "#1d4ed8",
  destructive: "#b91c1c",
}

const dark: Theme = {
  dark: true,
  background: "#0a0a0a",
  foreground: "#f5f5f5",
  muted: "#171717",
  mutedForeground: "#a3a3a3",
  border: "rgba(255,255,255,0.08)",
  card: "#111111",
  primary: "#f5f5f5",
  primaryForeground: "#262626",
  warning: "#fbbf24",
  success: "#34d399",
  info: "#60a5fa",
  destructive: "#f87171",
}

const ThemeContext = createContext<Theme>(light)

export const useTheme = (): Theme => useContext(ThemeContext)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme()

  return createElement(ThemeContext.Provider, { value: scheme === "dark" ? dark : light }, children)
}
