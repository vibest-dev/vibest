import { useLayoutEffect, useState } from "react"
import { useWindowDimensions } from "react-native"

import { useTheme } from "./theme.ts"

export const useOwnText = (value: string, onChange: (text: string) => void) => {
  const theme = useTheme()
  const { fontScale } = useWindowDimensions()
  const [typed, setTyped] = useState(value)
  const [given, setGiven] = useState({ text: value, theme, fontScale })
  const changedByApp = value !== typed

  if (given.theme !== theme || given.fontScale !== fontScale || (changedByApp && given.text !== value))
    setGiven({ text: value, theme, fontScale })

  useLayoutEffect(() => {
    if (changedByApp) setTyped(value)
  }, [changedByApp, value])

  return {
    defaultValue: given.text,
    value: changedByApp ? value : undefined,
    onChangeText: (text: string) => {
      setTyped(text)
      onChange(text)
    },
  }
}
