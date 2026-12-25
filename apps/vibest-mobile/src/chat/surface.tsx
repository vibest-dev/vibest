import { GlassView } from "expo-glass-effect"
import type { ReactNode } from "react"
import { StyleSheet, View } from "react-native"

import { GLASS, IOS } from "../platform.ts"
import { useTheme } from "../theme.ts"

const GROUND = { light: "rgba(255,255,255,0.7)", dark: "rgba(28,28,30,0.7)" }

export function Surface({ shrinks = false, children }: { shrinks?: boolean; children: ReactNode }) {
  const theme = useTheme()

  if (GLASS)
    return (
      <GlassView
        colorScheme={theme.dark ? "dark" : "light"}
        isInteractive
        style={[styles.surface, shrinks ? styles.shrinks : null]}
        tintColor={theme.dark ? GROUND.dark : GROUND.light}
      >
        {children}
      </GlassView>
    )

  return (
    <View
      style={[
        styles.surface,
        shrinks ? styles.shrinks : null,
        IOS ? styles.lined : null,
        { backgroundColor: theme.raised, borderColor: theme.separator },
      ]}
    >
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  surface: { borderRadius: 24, borderCurve: "continuous", overflow: "hidden" },
  shrinks: { flexShrink: 1 },
  lined: { borderWidth: StyleSheet.hairlineWidth },
})
