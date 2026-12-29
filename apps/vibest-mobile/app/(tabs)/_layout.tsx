import { Navigator, Redirect } from "expo-router"
import { NativeTabs } from "expo-router/native-tabs"
import { TabRouter } from "expo-router/react-navigation"

import { useComputers } from "../../src/computers.ts"
import { waitingIn } from "../../src/home.ts"
import { IOS } from "../../src/platform.ts"
import { CONNECT } from "../../src/routes.ts"
import { StartScreen } from "../../src/screens/start.tsx"
import { useTheme } from "../../src/theme.ts"
import { useHome } from "../../src/use-home.ts"
import { useWide } from "../../src/wide.ts"

function Tabs() {
  const theme = useTheme()
  const { home } = useHome()
  const waiting = waitingIn(home)

  return (
    <NativeTabs
      backgroundColor={IOS ? undefined : theme.bar}
      iconColor={IOS ? undefined : { default: theme.mutedForeground, selected: theme.onTintFill }}
      indicatorColor={theme.tintFill}
      labelVisibilityMode="labeled"
      minimizeBehavior="onScrollDown"
      tintColor={theme.tint}
    >
      <NativeTabs.Trigger name="(home)">
        <NativeTabs.Trigger.Icon
          md="forum"
          sf={{ default: "bubble.left.and.bubble.right", selected: "bubble.left.and.bubble.right.fill" }}
        />
        <NativeTabs.Trigger.Label>Agents</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="attention">
        <NativeTabs.Trigger.Icon md="notifications" sf={{ default: "bell", selected: "bell.fill" }} />
        <NativeTabs.Trigger.Label>Attention</NativeTabs.Trigger.Label>
        {waiting === 0 ? null : <NativeTabs.Trigger.Badge>{String(waiting)}</NativeTabs.Trigger.Badge>}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="projects">
        <NativeTabs.Trigger.Icon md="folder" sf={{ default: "folder", selected: "folder.fill" }} />
        <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="automation">
        <NativeTabs.Trigger.Icon md="schedule" sf={{ default: "clock", selected: "clock.fill" }} />
        <NativeTabs.Trigger.Label>Automation</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}

function TabsAsListsAtTheLeft() {
  return (
    <Navigator router={TabRouter}>
      <StartScreen />
    </Navigator>
  )
}

export default function TabsLayout() {
  const { list } = useComputers()
  const wide = useWide() !== null

  if (list.length === 0) return <Redirect href={CONNECT} />

  return wide ? <TabsAsListsAtTheLeft /> : <Tabs />
}
