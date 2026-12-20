import Ionicons from "@expo/vector-icons/Ionicons"
import { useOpenAttention } from "@vibest/app-api/project-data"
import { Tabs } from "expo-router/js-tabs"

import { useTheme } from "../../src/theme.ts"

export default function TabsLayout() {
  const theme = useTheme()
  const { open } = useOpenAttention()

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: theme.foreground,
        tabBarInactiveTintColor: theme.mutedForeground,
        tabBarStyle: { backgroundColor: theme.card, borderTopColor: theme.border },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Projects",
          tabBarIcon: ({ focused, size }) => (
            <Ionicons color={focused ? theme.foreground : theme.mutedForeground} name="folder-outline" size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="attention"
        options={{
          title: "Attention",
          tabBarIcon: ({ focused, size }) => (
            <Ionicons
              color={focused ? theme.foreground : theme.mutedForeground}
              name="notifications-outline"
              size={size}
            />
          ),
          tabBarBadge: open.length === 0 ? undefined : open.length,
        }}
      />
      <Tabs.Screen
        name="automation"
        options={{
          title: "Automation",
          tabBarIcon: ({ focused, size }) => (
            <Ionicons color={focused ? theme.foreground : theme.mutedForeground} name="timer-outline" size={size} />
          ),
        }}
      />
    </Tabs>
  )
}
