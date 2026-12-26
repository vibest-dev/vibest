import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme } from "expo-router"
import { StatusBar } from "expo-status-bar"
import { LogBox, StyleSheet } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { KeyboardProvider } from "react-native-keyboard-controller"
import { initialWindowMetrics, SafeAreaProvider } from "react-native-safe-area-context"

import { Banner } from "../src/banner.tsx"
import { Connection } from "../src/connection.tsx"
import { deviceStore } from "../src/credentials"
import { applyAppearance } from "../src/preferences.ts"
import { chatStack, detailStack, sheetStack } from "../src/stack-options.ts"
import { ThemeProvider, useTheme } from "../src/theme.ts"
import { ToastProvider } from "../src/toast.tsx"

export const unstable_settings = { anchor: "(tabs)" }

LogBox.ignoreLogs(["Require cycle"])

applyAppearance()

function Navigation() {
  const theme = useTheme()

  return (
    <NavigationTheme value={theme.dark ? DarkTheme : DefaultTheme}>
      <StatusBar style={theme.dark ? "light" : "dark"} />
      <Connection store={deviceStore}>
        <Stack screenOptions={detailStack(theme)}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="project/[environmentId]/[projectId]" options={{ title: "" }} />
          <Stack.Screen
            name="agent/[environmentId]/[projectId]/[sessionId]"
            options={{ ...chatStack(theme), title: "Agent" }}
          />
          <Stack.Screen name="changes/[environmentId]/[sessionId]" options={{ title: "Changes" }} />
          <Stack.Screen name="issue/[environmentId]/[projectId]/[issueId]" options={{ title: "" }} />
          <Stack.Screen name="automations/[environmentId]/[automationId]" options={{ title: "" }} />
          <Stack.Screen name="ask/[environmentId]/[projectId]/[attentionId]" options={{ title: "Answer" }} />
          <Stack.Screen name="computer/[environmentId]" options={{ title: "" }} />
          <Stack.Screen name="settings" options={{ title: "Settings" }} />
          <Stack.Screen name="new" options={{ ...sheetStack(theme), title: "New agent" }} />
          <Stack.Screen name="connect" options={{ title: "" }} />
          <Stack.Screen name="demo" options={{ headerShown: false }} />
        </Stack>
        <Banner />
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
