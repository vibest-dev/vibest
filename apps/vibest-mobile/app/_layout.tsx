import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme } from "expo-router"
import { StatusBar } from "expo-status-bar"
import { LogBox } from "react-native"
import { SafeAreaProvider } from "react-native-safe-area-context"

import { Connection } from "../src/connection.tsx"
import { deviceStore } from "../src/credentials.ts"
import { ThemeProvider, useTheme } from "../src/theme.ts"

LogBox.ignoreLogs(["Require cycle"])

function Navigation() {
  const theme = useTheme()
  const base = theme.dark ? DarkTheme : DefaultTheme

  return (
    <NavigationTheme
      value={{
        ...base,
        colors: {
          ...base.colors,
          background: theme.background,
          card: theme.card,
          text: theme.foreground,
          border: theme.border,
          primary: theme.primary,
        },
      }}
    >
      <StatusBar style={theme.dark ? "light" : "dark"} />
      <Connection store={deviceStore}>
        <Stack screenOptions={{ headerBackTitle: "Back" }}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="project/[environmentId]/[projectId]" options={{ title: "Project" }} />
          <Stack.Screen name="agent/[environmentId]/[projectId]/[sessionId]" options={{ title: "Agent" }} />
          <Stack.Screen name="issue/[environmentId]/[projectId]/[issueId]" options={{ title: "Issue" }} />
          <Stack.Screen name="automations/[environmentId]/[automationId]" options={{ title: "Automation" }} />
        </Stack>
      </Connection>
    </NavigationTheme>
  )
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <Navigation />
      </ThemeProvider>
    </SafeAreaProvider>
  )
}
