import { Host, SegmentedButton, SingleChoiceSegmentedButtonRow, Text } from "@expo/ui/jetpack-compose"
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers"
import { StyleSheet } from "react-native"

import { tap } from "./haptics.ts"
import type { SegmentProps } from "./segmented-picker-props.ts"
import { useTheme } from "./theme.ts"

export function Segment({ options, value, onChange }: SegmentProps) {
  const theme = useTheme()

  return (
    <Host matchContents={{ vertical: true }} style={styles.picker}>
      <SingleChoiceSegmentedButtonRow modifiers={[fillMaxWidth()]}>
        {options.map((option) => (
          <SegmentedButton
            colors={{
              activeContainerColor: theme.tintFill,
              activeContentColor: theme.onTintFill,
              inactiveContainerColor: "transparent",
              inactiveContentColor: theme.foreground,
              activeBorderColor: theme.faint,
              inactiveBorderColor: theme.faint,
            }}
            key={option.id}
            onClick={() => {
              tap()
              onChange(option.id)
            }}
            selected={option.id === value}
          >
            <SegmentedButton.Label>
              <Text>{option.label}</Text>
            </SegmentedButton.Label>
          </SegmentedButton>
        ))}
      </SingleChoiceSegmentedButtonRow>
    </Host>
  )
}

const styles = StyleSheet.create({ picker: { alignSelf: "stretch" } })
