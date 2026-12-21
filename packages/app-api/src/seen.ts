import { sessionKey, type VibestSession } from "@vibest/state/vibest-model"
import { useSyncExternalStore } from "react"

import { useApp } from "./context.ts"

type SessionInfo = VibestSession["session"]

export class SeenStore {
  readonly viewed = new Map<string, number>()
  readonly listeners = new Set<() => void>()
  version = 0

  mark(session: SessionInfo, at = Date.now()): void {
    this.viewed.set(sessionKey(session), at)
    this.version += 1

    for (const listener of this.listeners) listener()
  }

  seen = (session: SessionInfo): boolean =>
    (this.viewed.get(sessionKey(session)) ?? Number.NEGATIVE_INFINITY) >= (session.activeAt ?? 0)

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)

    return () => this.listeners.delete(listener)
  }
}

export const useSeen = (): SeenStore["seen"] => {
  const { seen } = useApp()

  useSyncExternalStore(seen.subscribe, () => seen.version)

  return seen.seen
}
