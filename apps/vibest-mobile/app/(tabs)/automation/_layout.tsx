import { Stack } from "expo-router"

import { tabStack } from "../../../src/stack-options.ts"
import { useTheme } from "../../../src/theme.ts"

export default function Layout() {
  return (
    <Stack screenOptions={tabStack(useTheme())}>
      <Stack.Screen name="index" options={{ title: "Automation" }} />
    </Stack>
  )
}
