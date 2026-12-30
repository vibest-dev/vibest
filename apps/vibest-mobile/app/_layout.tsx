import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationTheme, useRootNavigationState } from "expo-router"
import { StatusBar } from "expo-status-bar"
import { LogBox, StyleSheet, View } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { KeyboardProvider } from "react-native-keyboard-controller"
import { initialWindowMetrics, SafeAreaProvider } from "react-native-safe-area-context"

import { Banner } from "../src/banner.tsx"
import { Connection } from "../src/connection.tsx"
import { deviceStore } from "../src/credentials"
import { useOptionalYourDevices } from "../src/devices/context.tsx"
import { ICONS } from "../src/icon.tsx"
import { ListPane } from "../src/list-pane.tsx"
import { NotificationOpener } from "../src/notifications.tsx"
import { applyAppearance } from "../src/preferences.ts"
import { chatStack, detailStack, sheetStack } from "../src/stack-options.ts"
import { ThemeProvider, useTheme } from "../src/theme.ts"
import { ToastProvider } from "../src/toast.tsx"
import { IconButton } from "../src/ui.tsx"
import { useWide, WideProvider } from "../src/wide.ts"

export const unstable_settings = { anchor: "(tabs)" }

LogBox.ignoreLogs(["Require cycle"])

applyAppearance()

const WAY_BACK = new Set(["new", "connect"])

function Pages() {
  const theme = useTheme()
  const wide = useWide()
  const { offered: devicesOffered } = useOptionalYourDevices()
  const [start, first] = useRootNavigationState().routes[0]?.state?.routes ?? []

  const besideTheList = {
    animation: "none" as const,
    headerBackVisible: false,
    headerLeft:
      wide?.shown === false
        ? () => <IconButton label="Show the list" name={ICONS.showList} onPress={wide.toggle} />
        : undefined,
  }

  return (
    <View style={styles.pages}>
      <ListPane />
      <View style={styles.root}>
        <Stack
          screenOptions={({ route: { key, name } }) => ({
            ...detailStack(theme),
            ...(wide !== null && (key === start?.key || key === first?.key) && !WAY_BACK.has(name)
              ? besideTheList
              : null),
          })}
        >
          <Stack.Screen name="(tabs)" options={wide === null ? { headerShown: false } : { title: "" }} />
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
          <Stack.Screen name="devices" options={{ title: "Your devices" }} />
          <Stack.Screen name="new" options={{ ...sheetStack(theme), title: "New agent" }} />
          <Stack.Screen name="connect" options={{ title: "" }} />
          <Stack.Screen name="demo" options={{ headerShown: false }} />
        </Stack>
        <Banner />
        <NotificationOpener offered={devicesOffered} />
      </View>
    </View>
  )
}

function Navigation() {
  const theme = useTheme()

  return (
    <NavigationTheme value={theme.dark ? DarkTheme : DefaultTheme}>
      <StatusBar style={theme.dark ? "light" : "dark"} />
      <Connection store={deviceStore}>
        <WideProvider>
          <Pages />
        </WideProvider>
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

const styles = StyleSheet.create({ root: { flex: 1 }, pages: { flex: 1, flexDirection: "row" } })
