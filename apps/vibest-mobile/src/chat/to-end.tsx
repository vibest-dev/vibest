import { Pressable, StyleSheet, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { space, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"

export function ToEnd({ fresh, onPress }: { fresh: boolean; onPress: () => void }) {
  const theme = useTheme()
  const color = fresh ? theme.onTint : theme.foreground

  return (
    <View style={styles.place}>
      <Pressable
        accessibilityLabel={fresh ? "Jump to new messages" : "Jump to the end"}
        accessibilityRole="button"
        hitSlop={8}
        onPress={() => {
          tap()
          onPress()
        }}
        style={({ pressed }) => [
          styles.button,
          {
            backgroundColor: fresh ? theme.tint : theme.raised,
            borderColor: theme.separator,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <View style={styles.inner}>
          <Icon color={color} name={ICONS.down} size={16} />
          {fresh ? (
            <Txt color={color} kind="subhead" style={styles.word}>
              New
            </Txt>
          ) : null}
        </View>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  place: { alignSelf: "center", paddingBottom: space.sm },
  button: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
    boxShadow: "0 2px 10px rgba(0,0,0,0.12)",
  },
  inner: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 13 },
  word: { fontWeight: "600" },
})
