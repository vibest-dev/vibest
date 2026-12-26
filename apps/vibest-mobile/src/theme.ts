import { createContext, createElement, useContext, type ReactNode } from "react"
import * as Native from "react-native"
import { type ColorValue, Platform, useColorScheme } from "react-native"

export interface Theme {
  readonly dark: boolean
  readonly background: ColorValue
  readonly card: ColorValue
  readonly foreground: ColorValue
  readonly mutedForeground: ColorValue
  readonly faint: ColorValue
  readonly separator: ColorValue
  readonly fill: ColorValue
  readonly pressed: ColorValue
  readonly bar: ColorValue
  readonly tint: ColorValue
  readonly onTint: ColorValue
  readonly warning: ColorValue
  readonly success: ColorValue
  readonly info: ColorValue
  readonly destructive: ColorValue
}

const system = (name: string): ColorValue => Native.PlatformColor(name)

const ios = (dark: boolean): Theme => ({
  dark,
  background: system("systemGroupedBackground"),
  card: system("secondarySystemGroupedBackground"),
  foreground: system("label"),
  mutedForeground: system("secondaryLabel"),
  faint: system("tertiaryLabel"),
  separator: system("separator"),
  fill: system("tertiarySystemFill"),
  pressed: system("systemFill"),
  bar: system("systemBackground"),
  tint: system("systemBlue"),
  onTint: "#ffffff",
  warning: system("systemOrange"),
  success: system("systemGreen"),
  info: system("systemBlue"),
  destructive: system("systemRed"),
})

const light: Theme = {
  dark: false,
  background: "#f2f2f7",
  card: "#ffffff",
  foreground: "#1c1b1f",
  mutedForeground: "#5f5e66",
  faint: "#8e8d94",
  separator: "rgba(60,60,67,0.18)",
  fill: "rgba(118,118,128,0.12)",
  pressed: "rgba(118,118,128,0.2)",
  bar: "#ffffff",
  tint: "#3a5bd9",
  onTint: "#ffffff",
  warning: "#c25e00",
  success: "#1b7f3b",
  info: "#3a5bd9",
  destructive: "#c62828",
}

const dark: Theme = {
  dark: true,
  background: "#000000",
  card: "#1c1c1e",
  foreground: "#f2f2f7",
  mutedForeground: "#aeaeb2",
  faint: "#76767c",
  separator: "rgba(84,84,88,0.6)",
  fill: "rgba(118,118,128,0.24)",
  pressed: "rgba(118,118,128,0.36)",
  bar: "#121212",
  tint: "#8ea4ff",
  onTint: "#0b1033",
  warning: "#ffb454",
  success: "#5fd47f",
  info: "#8ea4ff",
  destructive: "#ff6b6b",
}

const ThemeContext = createContext<Theme>(light)

export const useTheme = (): Theme => useContext(ThemeContext)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme() === "dark"
  const value = Platform.OS === "ios" ? ios(scheme) : scheme ? dark : light

  return createElement(ThemeContext.Provider, { value }, children)
}
