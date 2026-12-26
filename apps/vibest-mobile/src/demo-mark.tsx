import { useRouter } from "expo-router"
import { Pressable, StyleSheet, View } from "react-native"

import { useComputers } from "./computers.ts"
import { SETTINGS } from "./routes.ts"
import { radius, space, useTheme } from "./theme.ts"
import { Txt } from "./ui.tsx"

export const useDemoExit = (): (() => void) | undefined => {
  const router = useRouter()
  const { demo } = useComputers()

  return demo ? () => router.push(SETTINGS) : undefined
}

export function DemoMark({ onPress }: { onPress: () => void }) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityLabel="Demo"
      accessibilityRole="button"
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [styles.place, pressed ? styles.pressed : null]}
    >
      <View style={[styles.mark, { backgroundColor: theme.tintFill }]}>
        <Txt color={theme.onTintFill} kind="footnote" maxFontSizeMultiplier={1.3} style={styles.word}>
          Demo
        </Txt>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  place: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.xs },
  pressed: { opacity: 0.6 },
  mark: { borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3 },
  word: { fontWeight: "600" },
})
