import { Pressable, StyleSheet, Text, View } from "react-native"

import { tap } from "./haptics.ts"
import type { SegmentProps } from "./segmented-picker-props.ts"
import { type, useTheme } from "./theme.ts"

export function Segment({ options, value, onChange }: SegmentProps) {
  const theme = useTheme()

  return (
    <View accessibilityRole="tablist" style={[styles.segment, { backgroundColor: theme.fill }]}>
      {options.map((option) => {
        const on = option.id === value

        return (
          <Pressable
            accessibilityLabel={option.label}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            key={option.id}
            onPress={() => {
              tap()
              onChange(option.id)
            }}
            style={[styles.item, on ? { backgroundColor: theme.dark ? theme.tintFill : theme.raised } : null]}
          >
            <Text style={[type.subhead, { color: on ? theme.foreground : theme.mutedForeground }]}>{option.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  segment: { flexDirection: "row", borderRadius: 999, padding: 2 },
  item: { flex: 1, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: 999 },
})
