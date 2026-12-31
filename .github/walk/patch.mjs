import fs from "node:fs"

const patch = (file, pairs) => {
  let text = fs.readFileSync(file, "utf8")

  for (const [from, to] of pairs) {
    if (text.split(from).length !== 2) throw new Error(`anchor in ${file}: ${from}`)
    text = text.replace(from, () => to)
  }

  fs.writeFileSync(file, text)
}

patch("packages/app-api/src/demo-work.ts", [
  [
    'import { DEMO, INFRA, NOTES, VIBEST, VIBEST_ON_SERVER, WEBSITE } from "./demo-data.ts"',
    'import { DEMO, INFRA, NOTES, SHOP, VIBEST, VIBEST_ON_SERVER, WEBSITE } from "./demo-data.ts"',
  ],
  [
    'import { demoSession, MINUTE, type SessionInfo, type Story, type Storyteller, tellTurn } from "./demo-story.ts"',
    'import { demoId, demoSession, MINUTE, type SessionInfo, type Story, type Storyteller, tellTurn } from "./demo-story.ts"',
  ],
  [
    "  return [specWriter, release, runner, reviewer, docs, bench, flaky, backups, notesSync, flags]",
    `  const seedCounter = storyOf(
    demoSession(demoId("ses", 11), SHOP, "Seed counter", {
      harness: "pi",
      state: "stopped",
      needs: "look",
      ...ended("completed", "Counted 140 packets of broad beans and 95 packets of winter garlic.", now - 15 * MINUTE),
    }),
    "idle",
  )

  tellTurn(
    seedCounter,
    {
      startedAt: now - 16 * MINUTE,
      said: [{ messageId: 1, text: "Count the broad beans and winter garlic packets." }],
    },
    [tell.say("Counted 140 packets of broad beans and 95 packets of winter garlic.")],
  )

  return [specWriter, release, runner, reviewer, docs, bench, flaky, backups, notesSync, flags, seedCounter]`,
  ],
])

const app = "apps/vibest-mobile/"

patch(`${app}src/ui.tsx`, [
  [
    'import { Children, isValidElement, type ReactNode, useEffect, useState } from "react"',
    'import { Children, isValidElement, type ReactNode, type RefObject, useEffect, useState } from "react"',
  ],
  [
    "  fab,\n  onRefresh,\n}: {\n  children: ReactNode\n  form?: boolean\n  reading?: boolean\n  footer?: ReactNode\n  fab?: FabProps\n  onRefresh?: () => Promise<void>\n}) {",
    "  fab,\n  onRefresh,\n  scrollRef,\n}: {\n  children: ReactNode\n  form?: boolean\n  reading?: boolean\n  footer?: ReactNode\n  fab?: FabProps\n  onRefresh?: () => Promise<void>\n  scrollRef?: RefObject<ScrollView | null>\n}) {",
  ],
  [
    "    <Scroll\n      contentContainerStyle={[",
    "    <Scroll\n      ref={form ? undefined : scrollRef}\n      contentContainerStyle={[",
  ],
])

patch(`${app}src/screens/home.tsx`, [
  [
    'import { useRouter } from "expo-router"',
    'import { useRouter } from "expo-router"\nimport { useEffect, useRef, useState } from "react"\nimport { type ScrollView, Settings, View } from "react-native"',
  ],
  [
    "function Overview({ now, onStart, connected }: { now: number; onStart: () => void; connected: boolean }) {",
    "function Overview({ now, onStart, connected, onFinishedY }: { now: number; onStart: () => void; connected: boolean; onFinishedY?: (y: number) => void }) {",
  ],
  [
    `      {home.finished.length === 0 ? null : (
        <Section inset={MARK_ROW_INSET} title="Finished">
          {rows(home.finished)}
        </Section>
      )}`,
    `      {home.finished.length === 0 ? null : (
        <View onLayout={({ nativeEvent }) => onFinishedY?.(nativeEvent.layout.y)}>
          <Section inset={MARK_ROW_INSET} title="Finished">
            {rows(home.finished)}
          </Section>
        </View>
      )}`,
  ],
  [
    '  const query = useSearch("Search by name", home.all.length > 1)',
    `  const query = useSearch("Search by name", home.all.length > 1)
  const scrollRef = useRef<ScrollView | null>(null)
  const [finishedY, setFinishedY] = useState<number | null>(null)

  useEffect(() => {
    if (Settings.get("walkState") !== "home-finished" || finishedY === null || home.finished.length === 0) return

    let readyTimer: ReturnType<typeof setTimeout> | undefined

    const scrollTimer = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: Math.max(0, finishedY - 120), animated: false })
      readyTimer = setTimeout(() => Settings.set({ walkReady: String(Settings.get("walkRun")) }), 1000)
    }, 2000)

    return () => {
      clearTimeout(scrollTimer)
      clearTimeout(readyTimer)
    }
  }, [finishedY, home.finished.length])`,
  ],
  [
    '      <Screen fab={{ icon: "plus", label: "New agent", onPress: start, disabled: !connected }} onRefresh={refresh}>',
    '      <Screen fab={{ icon: "plus", label: "New agent", onPress: start, disabled: !connected }} onRefresh={refresh} scrollRef={scrollRef}>',
  ],
  [
    "          <Overview connected={connected} now={now} onStart={start} />",
    "          <Overview connected={connected} now={now} onFinishedY={setFinishedY} onStart={start} />",
  ],
])

patch(`${app}app/_layout.tsx`, [
  [
    'useRootNavigationState } from "expo-router"',
    'useRootNavigationState } from "expo-router"\nimport { useEffect } from "react"',
  ],
  ["import { LogBox, StyleSheet, View }", "import { LogBox, Settings, StyleSheet, View }"],
  [
    'import { Connection } from "../src/connection.tsx"',
    'import { useComputers } from "../src/computers.ts"\nimport { Connection } from "../src/connection.tsx"',
  ],
  [
    "function Pages() {",
    `function Walk() {
  const navKey = useRootNavigationState()?.key
  const { demo, showDemo } = useComputers()
  const state = Settings.get("walkState")

  useEffect(() => {
    if (typeof state !== "string" || !navKey) return
    if (!demo) void showDemo()
  }, [demo, navKey, showDemo, state])

  return null
}

function Pages() {`,
  ],
  [
    "        <NotificationOpener offered={devicesOffered} />",
    "        <NotificationOpener offered={devicesOffered} />\n        <Walk />",
  ],
])
