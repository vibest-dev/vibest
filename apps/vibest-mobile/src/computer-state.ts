import { ago } from "@vibest/state/automations"
import { relativeTime, type VibestEnvironment, type VibestState } from "@vibest/state/vibest-model"

import { ICONS, type IconName } from "./icon.tsx"
import type { ToneName } from "./theme.ts"

export interface ComputerLook {
  readonly text: string
  readonly tone: ToneName
}

const LOOKS: Readonly<Record<VibestEnvironment["status"], ComputerLook>> = {
  connected: { text: "Connected", tone: "done" },
  connecting: { text: "Connecting", tone: "idle" },
  needs_login: { text: "Signed out", tone: "needs-you" },
  needs_upgrade: { text: "Different version", tone: "needs-you" },
  unreachable: { text: "Offline", tone: "idle" },
}

export const computerLook = (status: VibestEnvironment["status"]): ComputerLook => LOOKS[status]

export const isConnecting = ({ environments }: VibestState): boolean =>
  environments.some(({ status }) => status === "connecting")

export const isAway = ({ status }: VibestEnvironment): boolean => status !== "connected" && status !== "connecting"

export const seenAgo = (at: number, now: number): string =>
  relativeTime(at, now) === "now" ? "just now" : ago(at, now)

const KIND_ICONS = new Map<string, IconName>([
  ["laptop", ICONS.laptop],
  ["server", ICONS.server],
  ["linux", ICONS.server],
  ["cloud", ICONS.cloud],
])

export const computerIcon = (kind: string | undefined): IconName => KIND_ICONS.get(kind ?? "") ?? ICONS.computer
