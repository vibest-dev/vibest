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
    'import { demoSession, MINUTE, type SessionInfo, type Story, type Storyteller, tellTurn } from "./demo-story.ts"',
    'import { demoId, demoSession, MINUTE, type SessionInfo, type Story, type Storyteller, tellTurn } from "./demo-story.ts"',
  ],
  [
    "  return [specWriter, release, runner, reviewer, docs, bench, flaky, backups, notesSync, flags]",
    `  const seedCounter = storyOf(
    demoSession(demoId("ses", 11), WEBSITE, "Seed counter", {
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

  const shelfLabels = storyOf(
    demoSession(demoId("ses", 12), WEBSITE, "Shelf labels", {
      harness: "pi",
      state: "stopped",
      ...ended("completed", "Printed the winter shelf labels.", now - 5 * HOUR),
    }),
    "idle",
  )

  tellTurn(
    shelfLabels,
    {
      startedAt: now - 5 * HOUR - MINUTE,
      said: [{ messageId: 1, text: "Print the winter shelf labels." }],
    },
    [tell.say("Printed the winter shelf labels.")],
  )

  return [specWriter, release, runner, reviewer, docs, bench, flaky, backups, notesSync, flags, seedCounter, shelfLabels]`,
  ],
])

const app = "apps/vibest-mobile/"

patch(`${app}app/_layout.tsx`, [
  [
    'useRootNavigationState } from "expo-router"',
    'useRootNavigationState, useRouter } from "expo-router"\nimport { useEffect, useRef } from "react"\nimport { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"',
  ],
  ["import { LogBox, StyleSheet, View }", "import { LogBox, Settings, StyleSheet, View }"],
  [
    'import { Connection } from "../src/connection.tsx"',
    'import { useComputers } from "../src/computers.ts"\nimport { Connection } from "../src/connection.tsx"\nimport { askHref, projectHref } from "../src/routes.ts"',
  ],
  [
    "function Pages() {",
    `function Walk() {
  const router = useRouter()
  const navKey = useRootNavigationState()?.key
  const { demo, showDemo } = useComputers()
  const moved = useRef(false)
  const state = Settings.get("walkState")

  useEffect(() => {
    if (moved.current || typeof state !== "string" || !navKey) return
    if (!demo) return void showDemo()
    moved.current = true

    setTimeout(() => {
      if (state === "projects") router.navigate("/projects" as never)
      else if (state === "project") router.push(projectHref(DEMO_MACHINE, DEMO.website) as never)
      else if (state === "ask") router.push(askHref(DEMO_MACHINE, DEMO.vibest, DEMO.ask) as never)

      setTimeout(() => Settings.set({ walkReady: String(Settings.get("walkRun")) }), 3000)
    }, 800)
  }, [demo, navKey, router, showDemo, state])

  return null
}

function Pages() {`,
  ],
  [
    "        <NotificationOpener offered={devicesOffered} />",
    "        <NotificationOpener offered={devicesOffered} />\n        <Walk />",
  ],
])
