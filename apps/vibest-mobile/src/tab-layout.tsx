import { Stack } from "expo-router"

import { tabStack } from "./stack-options.ts"
import { useTheme } from "./theme.ts"

export const tabLayout = (title: string) =>
  function TabLayout() {
    return (
      <Stack screenOptions={tabStack(useTheme())}>
        <Stack.Screen name="index" options={{ title }} />
      </Stack>
    )
  }
