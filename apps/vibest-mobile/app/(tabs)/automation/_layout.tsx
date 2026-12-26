import { Stack } from "expo-router"

import { tabStack } from "../../../src/platform.ts"

export default function Layout() {
  return (
    <Stack screenOptions={tabStack}>
      <Stack.Screen name="index" options={{ title: "Automation" }} />
    </Stack>
  )
}
