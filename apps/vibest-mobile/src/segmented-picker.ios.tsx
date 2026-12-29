import { Host, Picker, Text } from "@expo/ui/swift-ui"
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers"
import { StyleSheet } from "react-native"

import type { SegmentProps } from "./segmented-picker-props.ts"

export function Segment({ options, value, onChange }: SegmentProps) {
  return (
    <Host matchContents={{ vertical: true }} style={styles.picker}>
      <Picker modifiers={[pickerStyle("segmented")]} onSelectionChange={(id: string) => onChange(id)} selection={value}>
        {options.map((option) => (
          <Text key={option.id} modifiers={[tag(option.id)]}>
            {option.label}
          </Text>
        ))}
      </Picker>
    </Host>
  )
}

const styles = StyleSheet.create({ picker: { alignSelf: "stretch" } })
