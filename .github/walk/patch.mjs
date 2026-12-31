import fs from "node:fs"

const patch = (file, pairs) => {
  let text = fs.readFileSync(file, "utf8")
  for (const [from, to] of pairs) {
    if (text.split(from).length !== 2) throw new Error("anchor in " + file + ": " + from)
    text = text.replace(from, () => to)
  }
  fs.writeFileSync(file, text)
}

const app = "apps/vibest-mobile/"

patch(app + "src/devices/context.tsx", [
  ["export const YOUR_DEVICES_OFFERED = false", "export const YOUR_DEVICES_OFFERED = true"],
])

patch(app + "src/devices/demo.ts", [
  [
    'import { listeners } from "@vibest/app-api/listeners"',
    'import { listeners } from "@vibest/app-api/listeners"\nimport { Settings } from "react-native"',
  ],
  [
    "export class DemoDevicesStore implements DevicesActions {\n  snapshot = NOT_SIGNED_IN",
    `const walkSnapshot = (): DevicesSnapshot => {
  const account = { ...OWN, phoneId: OWN_ID, news: false }
  const signedIn: DevicesSnapshot = { ...NOT_SIGNED_IN, account, serverPhones: phones() }
  const { code, peerName: _, ...early } = ASKS
  const asked: ActivePairing = { ...early, role: "new" }

  switch (Settings.get("walkState")) {
    case "waiting":
      return { ...signedIn, pairings: [{ ...asked, stage: "committed" }] }
    case "digits-new":
      return { ...signedIn, pairings: [{ ...asked, code, peerName: "iPhone" }] }
    case "alone":
      return { ...signedIn, serverPhones: phones().slice(0, 1), pairings: [] }
    case "digits-existing":
      return { ...signedIn, pairings: [ASKS] }
    case "list":
    case "remove":
      return { ...signedIn, trusted: { [IPAD_ID]: TRUSTED } }
    case "unreachable":
      return { ...signedIn, trusted: { [IPAD_ID]: TRUSTED }, serviceError: "Couldn't reach the account service." }
    case "missed":
      return {
        ...signedIn,
        serverPhones: phones().slice(0, 1),
        removal: { phoneId: IPAD_ID, deviceName: "iPad", from: ["Mac mini"], missed: ["Build server"] },
      }
    case "removed":
      return {
        ...signedIn,
        serverPhones: phones().slice(0, 1),
        removal: { phoneId: IPAD_ID, deviceName: "iPad", from: ["Mac mini", "Build server"], missed: [] },
      }
    case "only-signed-out":
      return {
        ...signedIn,
        serverPhones: phones().slice(0, 1),
        removal: { phoneId: IPAD_ID, deviceName: "iPad", from: [], missed: [] },
      }
    case "again":
    case "refused":
      return { ...signedIn, asking: "refused" }
    case "looking":
      return { ...signedIn, asking: "due" }
    case "delete":
      return { ...signedIn, trusted: { [IPAD_ID]: TRUSTED } }
    default:
      return NOT_SIGNED_IN
  }
}

export class DemoDevicesStore implements DevicesActions {
  snapshot: DevicesSnapshot = walkSnapshot()`,
  ],
])

patch(app + "src/connection.tsx", [
  [
    "import { type ReactNode, useCallback,",
    'import { Settings } from "react-native"\nimport { type ReactNode, useCallback,',
  ],
  [
    "list: demo ? DEMO_COMPUTERS : computers,",
    'list: demo ? (["waiting", "digits-new", "alone", "again", "looking"].includes(String(Settings.get("walkState"))) ? [] : DEMO_COMPUTERS) : computers,',
  ],
])

patch(app + "src/screens/devices.tsx", [
  ['import { useState } from "react"', 'import { useEffect, useState } from "react"'],
  ["import { Alert, StyleSheet }", "import { Alert, Settings, StyleSheet }"],
  [
    "  useWatchDevices()\n",
    `  useWatchDevices()

  useEffect(() => {
    const state = Settings.get("walkState")
    if (state !== "remove" && state !== "delete") return
    const timer = setTimeout(() => (state === "remove" ? askRemove("10".repeat(32), "iPad") : askDeleteAccount()), 800)
    return () => clearTimeout(timer)
  }, [])
`,
  ],
])

patch(app + "app/_layout.tsx", [
  [
    'useRootNavigationState } from "expo-router"',
    'useRootNavigationState, useRouter } from "expo-router"\nimport { useEffect, useRef } from "react"',
  ],
  ["import { LogBox, StyleSheet, View }", "import { LogBox, Settings, StyleSheet, View }"],
  [
    'import { Connection } from "../src/connection.tsx"',
    'import { useComputers } from "../src/computers.ts"\nimport { Connection } from "../src/connection.tsx"',
  ],
  [
    "function Pages() {",
    `function Walk() {
  const router = useRouter()
  const navKey = useRootNavigationState()?.key
  const { demo, showDemo } = useComputers()
  const moved = useRef(false)
  const route = Settings.get("walkRoute")

  useEffect(() => {
    if (moved.current || typeof route !== "string" || !navKey) return
    if (!demo) return void showDemo()
    moved.current = true
    router.push(route as never)
    setTimeout(() => Settings.set({ walkReady: String(Settings.get("walkRun")) }), 2500)
  }, [demo, navKey, route, router, showDemo])

  return null
}

function Pages() {`,
  ],
  [
    "        <NotificationOpener offered={devicesOffered} />",
    "        <NotificationOpener offered={devicesOffered} />\n        <Walk />",
  ],
])
