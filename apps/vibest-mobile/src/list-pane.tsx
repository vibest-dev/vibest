import { useGroups } from "@vibest/app-api/project-data"
import { usePathname, useRouter } from "expo-router"
import { useMemo, useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context"

import { useComputers } from "./computers.ts"
import { DemoMark } from "./demo-mark.tsx"
import { waitingIn } from "./home.ts"
import { Icon, ICONS } from "./icon.tsx"
import { ListPlaceContext } from "./list-place.ts"
import { useListTab } from "./list-tab.ts"
import { IOS } from "./platform.ts"
import { newAgentHref, SETTINGS } from "./routes.ts"
import { AttentionScreen } from "./screens/attention.tsx"
import { AutomationList } from "./screens/automation.tsx"
import { HomeScreen } from "./screens/home.tsx"
import { ProjectsScreen } from "./screens/projects.tsx"
import { radius, space, useTheme } from "./theme.ts"
import { Field, IconButton, Txt } from "./ui.tsx"
import { useHome } from "./use-home.ts"
import { useWide } from "./wide.ts"

const TABS = [
  { route: "(home)", label: "Agents", icon: ICONS.chats, search: "Search by name", List: HomeScreen },
  { route: "attention", label: "Attention", icon: ICONS.attention, search: null, List: AttentionScreen },
  { route: "projects", label: "Projects", icon: ICONS.projects, search: "Search projects", List: ProjectsScreen },
  { route: "automation", label: "Automation", icon: ICONS.automation, search: null, List: AutomationList },
] as const

type Tab = (typeof TABS)[number]

const KEEPS_ITS_ROUND_ENDS_ON_ANDROID = { collapsable: false } as const

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }

const NOT_FROM_THE_LIST = /^\/(changes|connect|demo|new)\b/

const useChosen = (): string => {
  const path = usePathname()
  const [chosen, setChosen] = useState(path)

  if (path !== chosen && !NOT_FROM_THE_LIST.test(path)) setChosen(path)

  return chosen
}

function TabButton({
  tab: { label, icon },
  selected,
  count,
  onPress,
}: {
  tab: Tab
  selected: boolean
  count: number
  onPress: () => void
}) {
  const theme = useTheme()
  const color = selected ? theme.onTintFill : theme.mutedForeground

  return (
    <Pressable
      accessibilityLabel={count === 0 ? label : `${label}, ${count}`}
      accessibilityRole="tab"
      aria-selected={selected}
      onPress={onPress}
      style={styles.tab}
    >
      <View
        {...KEEPS_ITS_ROUND_ENDS_ON_ANDROID}
        style={[styles.tabIcon, selected ? { backgroundColor: theme.tintFill } : null]}
      >
        <Icon color={color} name={icon} size={22} />
        {count === 0 ? null : (
          <View style={[styles.badge, { backgroundColor: theme.tones.error.mark }]}>
            <Txt color="#ffffff" kind="group" maxFontSizeMultiplier={1.2}>
              {count}
            </Txt>
          </View>
        )}
      </View>
      <Txt color={color} kind="small" maxFontSizeMultiplier={1.2} numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  )
}

export function ListPane() {
  const theme = useTheme()
  const router = useRouter()
  const wide = useWide()
  const insets = useSafeAreaInsets()
  const besideWindowButtons = useSafeAreaInsets({ cornerAdaptation: "horizontal" })
  const { state, home } = useHome()
  const connected = state.environments.some(({ status }) => status === "connected")
  const groups = useGroups()
  const { demo } = useComputers()
  const chosen = useChosen()
  const { open: route, show } = useListTab()
  const [query, setQuery] = useState("")

  const place = useMemo(() => {
    const open = (href: string) => {
      if (href === chosen) return router.dismissTo(href)

      if (router.canDismiss()) router.dismissAll()
      router.push(href)
    }

    return { chosen, open, query }
  }, [chosen, query, router])

  if (wide === null) return null

  const tab = TABS.find((each) => each.route === route) ?? TABS[0]
  const { List } = tab

  const showSearch =
    tab.search !== null &&
    (tab.route !== "(home)" || home.all.length > 1) &&
    (tab.route !== "projects" || groups.length > 1)

  return (
    <View
      style={[
        styles.pane,
        {
          width: wide.list,
          paddingTop: insets.top,
          paddingLeft: insets.left,
          backgroundColor: theme.background,
          borderColor: theme.separator,
          display: wide.shown ? "flex" : "none",
        },
      ]}
      testID="list-pane"
    >
      <View style={[styles.head, { marginLeft: besideWindowButtons.left - insets.left }]}>
        <Txt accessibilityRole="header" kind="title" numberOfLines={1} style={styles.title}>
          {tab.label}
        </Txt>
        {demo ? <DemoMark onPress={() => place.open(SETTINGS)} /> : null}
        <IconButton label="Settings" name={ICONS.settings} onPress={() => place.open(SETTINGS)} />
        {IOS ? (
          <IconButton
            disabled={!connected}
            label="New agent"
            name={ICONS.add}
            onPress={() => router.push(newAgentHref())}
          />
        ) : null}
        <IconButton label="Hide the list" name={ICONS.hideList} onPress={wide.toggle} />
      </View>
      {showSearch && tab.search !== null ? (
        <View style={[styles.search, { backgroundColor: theme.fill }]}>
          <Icon color={theme.mutedForeground} name={ICONS.search} size={18} />
          <View style={styles.field}>
            <Field label={tab.search} onChange={setQuery} value={query} />
          </View>
        </View>
      ) : null}
      <View style={styles.list}>
        <ListPlaceContext value={place}>
          <SafeAreaInsetsContext value={NO_INSETS}>
            <List />
          </SafeAreaInsetsContext>
        </ListPlaceContext>
      </View>
      <View
        accessibilityRole="tablist"
        style={[styles.tabs, { borderColor: theme.separator, paddingBottom: Math.max(insets.bottom, space.xs) }]}
      >
        {TABS.map((each) => (
          <TabButton
            count={each.label === "Attention" ? waitingIn(home) : 0}
            key={each.label}
            onPress={() => {
              show(each.route)
              setQuery("")
            }}
            selected={each === tab}
            tab={each}
          />
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  pane: { borderRightWidth: StyleSheet.hairlineWidth },
  head: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: IOS ? 44 : 64,
    marginBottom: IOS ? space.md : 0,
    paddingLeft: space.lg + space.xs,
    paddingRight: space.xs,
  },
  title: { flex: 1 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: space.lg,
    marginBottom: space.sm,
    paddingLeft: space.lg,
    borderRadius: radius.pill,
    overflow: "hidden",
  },
  field: { flex: 1 },
  list: { flex: 1 },
  tabs: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.sm },
  tab: { flex: 1, alignItems: "center", gap: 2, minHeight: 48 },
  tabIcon: { width: 56, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  badge: {
    position: "absolute",
    top: -2,
    left: 32,
    minWidth: 20,
    paddingHorizontal: space.xs,
    borderRadius: 10,
    alignItems: "center",
  },
})
