import { useOpenAttention } from "@vibest/app-api/project-data"
import { NativeTabs } from "expo-router/native-tabs"

export default function TabsLayout() {
  const { open } = useOpenAttention()

  return (
    <NativeTabs minimizeBehavior="onScrollDown">
      <NativeTabs.Trigger name="(projects)">
        <NativeTabs.Trigger.Icon md="folder" sf={{ default: "folder", selected: "folder.fill" }} />
        <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="attention">
        <NativeTabs.Trigger.Icon md="notifications" sf={{ default: "bell", selected: "bell.fill" }} />
        <NativeTabs.Trigger.Label>Attention</NativeTabs.Trigger.Label>
        {open.length === 0 ? null : <NativeTabs.Trigger.Badge>{String(open.length)}</NativeTabs.Trigger.Badge>}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="automation">
        <NativeTabs.Trigger.Icon md="schedule" sf={{ default: "clock", selected: "clock.fill" }} />
        <NativeTabs.Trigger.Label>Automation</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
