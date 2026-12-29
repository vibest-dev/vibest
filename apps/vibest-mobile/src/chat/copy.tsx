import * as Clipboard from "expo-clipboard"
import { useEffect, useState } from "react"
import { AccessibilityInfo } from "react-native"

import { ICONS } from "../icon.tsx"
import { useTheme } from "../theme.ts"
import { IconButton, tap } from "../ui.tsx"

const SHOWN_FOR = 1500

export function CopyButton({ text, label }: { text: string; label: string }) {
  const theme = useTheme()
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), SHOWN_FOR)

    return () => clearTimeout(timer)
  }, [copied])

  return (
    <IconButton
      color={copied ? theme.success : theme.mutedForeground}
      label={label}
      name={copied ? ICONS.check : ICONS.copy}
      onPress={() => {
        tap()
        void Clipboard.setStringAsync(text)
        setCopied(true)
        AccessibilityInfo.announceForAccessibility("Copied")
      }}
      size={17}
    />
  )
}
