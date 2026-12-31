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

patch(`${app}src/devices/context.tsx`, [
  ["export const YOUR_DEVICES_OFFERED = false", "export const YOUR_DEVICES_OFFERED = true"],
])

patch(`${app}src/devices/demo.ts`, [
  [
    'import { listeners } from "@vibest/app-api/listeners"',
    'import { listeners } from "@vibest/app-api/listeners"\nimport { Settings } from "react-native"',
  ],
  [
    "export class DemoDevicesStore implements DevicesActions {\n  snapshot = NOT_SIGNED_IN",
    `const walkSnapshot = (): DevicesSnapshot => {
  if (Settings.get("walkState") !== "devices") return NOT_SIGNED_IN
  const account = { ...OWN, phoneId: OWN_ID, news: false }

  return { ...NOT_SIGNED_IN, account, serverPhones: phones(), trusted: { [IPAD_ID]: TRUSTED } }
}

export class DemoDevicesStore implements DevicesActions {
  snapshot: DevicesSnapshot = walkSnapshot()`,
  ],
])

patch(`${app}src/screens/new-agent.tsx`, [
  ['import { useState } from "react"', 'import { useEffect, useState } from "react"'],
  [
    'import { ScrollView, StyleSheet, View } from "react-native"',
    'import { ScrollView, Settings, StyleSheet, View } from "react-native"',
  ],
  [
    "  const [open, setOpen] = useState<Open>(null)\n",
    `  const [open, setOpen] = useState<Open>(null)

  useEffect(() => {
    if (Settings.get("walkState") !== "new-agent-project") return
    const timer = setTimeout(() => setOpen("project"), 600)

    return () => clearTimeout(timer)
  }, [])
`,
  ],
])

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
    'import { useComputers } from "../src/computers.ts"\nimport { Connection } from "../src/connection.tsx"\nimport { agentHref, DEVICES, newAgentHref, projectHref } from "../src/routes.ts"',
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
      if (state === "projects") router.replace("/(tabs)/projects")
      else if (state === "project") router.push(projectHref(DEMO_MACHINE, DEMO.vibest) as never)
      else if (state === "new-agent-project")
        router.push(newAgentHref({ environmentId: DEMO_MACHINE, projectId: DEMO.vibest }) as never)
      else if (state === "agent-steps") router.push(agentHref(DEMO_MACHINE, DEMO.shop, DEMO.chats.retry) as never)
      else if (state === "devices") router.push(DEVICES as never)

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
