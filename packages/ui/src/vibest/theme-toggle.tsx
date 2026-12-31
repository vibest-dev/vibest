import { Button } from "@vibest/ui/components/button"
import * as React from "react"

import { Icon } from "./icon.tsx"

const storageKey = "vibest-theme"

type Theme = "light" | "dark"

const initialTheme = (): Theme => {
  const stored = localStorage.getItem(storageKey)

  if (stored === "light" || stored === "dark") return stored

  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

export const applyStoredTheme = (): void => {
  document.documentElement.classList.toggle("dark", initialTheme() === "dark")
}

export function ThemeToggle(): React.ReactElement {
  const [theme, setTheme] = React.useState(initialTheme)

  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark")
  }, [theme])

  const next: Theme = theme === "dark" ? "light" : "dark"

  return (
    <Button
      aria-label={next === "dark" ? "Dark theme" : "Light theme"}
      data-theme={theme}
      onClick={() => {
        localStorage.setItem(storageKey, next)
        setTheme(next)
      }}
      size="icon-sm"
      variant="ghost"
    >
      {theme === "dark" ? <Icon name="sun" /> : <Icon name="moon" />}
    </Button>
  )
}
