import fs from "node:fs"

const patch = (file, pairs) => {
  let text = fs.readFileSync(file, "utf8")

  for (const [from, to] of pairs) {
    if (text.split(from).length !== 2) throw new Error(`anchor in ${file}: ${from}`)
    text = text.replace(from, () => to)
  }

  fs.writeFileSync(file, text)
}

const app = "apps/vibest-mobile/"

patch(`${app}src/screens/agent.tsx`, [
  ["  Pressable,\n  StyleSheet,", "  Pressable,\n  Settings,\n  StyleSheet,"],
  [
    "  const { rows, open, toggle, newest, transcript, failed, tooOld, unsupported, loadOlder } = conversation\n",
    `  const { rows, open, toggle, newest, transcript, failed, tooOld, unsupported, loadOlder } = conversation
  const walked = useRef(false)

  useEffect(() => {
    if (walked.current || Settings.get("walkState") !== "agent-steps") return
    const fold = [...rows].reverse().find((row) => row.line.type === "worked" || row.line.type === "group")

    if (fold === undefined) return
    walked.current = true
    toggle(fold.key)
  }, [rows, toggle])
`,
  ],
])

patch(`${app}app/_layout.tsx`, [
  [
    'useRootNavigationState } from "expo-router"',
    'useRootNavigationState, useRouter } from "expo-router"\nimport { useEffect, useRef } from "react"\nimport { DEMO, DEMO_MACHINE } from "@vibest/app-api/demo"',
  ],
  ["import { LogBox, StyleSheet, View }", "import { LogBox, Settings, StyleSheet, View }"],
  [
    'import { Connection } from "../src/connection.tsx"',
    'import { useComputers } from "../src/computers.ts"\nimport { Connection } from "../src/connection.tsx"\nimport { agentHref, projectHref, SETTINGS } from "../src/routes.ts"',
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
      if (state === "project") router.push(projectHref(DEMO_MACHINE, DEMO.vibest) as never)
      else if (state === "settings") router.push(SETTINGS as never)
      else if (state === "agent-steps") router.push(agentHref(DEMO_MACHINE, DEMO.shop, DEMO.chats.retry) as never)

      setTimeout(() => Settings.set({ walkReady: String(Settings.get("walkRun")) }), 3000)
    }, 500)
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
