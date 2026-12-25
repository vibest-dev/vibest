import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme } from "expo-router"
import { StatusBar } from "expo-status-bar"
import { LogBox, StyleSheet } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { KeyboardProvider } from "react-native-keyboard-controller"
import { initialWindowMetrics, SafeAreaProvider } from "react-native-safe-area-context"

import { Connection } from "../src/connection.tsx"
import { deviceStore } from "../src/credentials"
import { detailStack } from "../src/stack-options.ts"
import { ThemeProvider, useTheme } from "../src/theme.ts"
import { ToastProvider } from "../src/toast.tsx"

LogBox.ignoreLogs(["Require cycle"])

function Navigation() {
  const theme = useTheme()

  return (
    <NavigationTheme value={theme.dark ? DarkTheme : DefaultTheme}>
      <StatusBar style={theme.dark ? "light" : "dark"} />
      <Connection store={deviceStore}>
        <Stack screenOptions={detailStack(theme)}>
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
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <KeyboardProvider>
          <ThemeProvider>
            <ToastProvider>
              <Navigation />
            </ToastProvider>
          </ThemeProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}

const styles = StyleSheet.create({ root: { flex: 1 } })
