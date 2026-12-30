import { Stack } from "expo-router"
import { StyleSheet, View } from "react-native"

import { DemoMark } from "./demo-mark.tsx"
import type { HeaderActionsProps } from "./header-actions-props.ts"
import { useListPlace } from "./list-place.ts"
import { IconButton } from "./ui.tsx"

export function HeaderActions({ left, right, demo }: HeaderActionsProps) {
  const beside = useListPlace() !== null
  const actions = [left, right].filter((each) => each !== undefined)

  if (beside) return null

  return (
    <Stack.Screen
      options={{
        headerRight: () => (
          <View style={styles.actions}>
            {demo === undefined ? null : <DemoMark onPress={demo} />}
            {actions.map(({ label, icon, onPress, disabled }) => (
              <IconButton disabled={disabled} key={label} label={label} name={icon} onPress={onPress} />
            ))}
          </View>
        ),
      }}
    />
  )
}

const styles = StyleSheet.create({ actions: { flexDirection: "row" } })
