import { TAB_PREFIX } from "./project-space.ts"
import { markRead } from "./turn-replies.ts"
import { LOCAL } from "./vibest-model.ts"
import { viewState } from "./view-state.ts"

export const sessionKey = (session: { readonly machine: string; readonly id: string }): string =>
  `${session.machine}:${session.id}`

export const feedShown = (key: string): boolean => viewState.feedSessions.get().includes(key)

export const toggleFeed = (key: string): void => {
  const shown = viewState.feedSessions.get()

  viewState.feedSessions.set(shown.includes(key) ? shown.filter((k) => k !== key) : [...shown, key])
}

export const tabSessionKey = (tab: string): string | null => {
  const parts = tab.split("/")
  const name = parts.at(-1) ?? ""
  const machine = parts.length > 1 ? parts.slice(0, -1).join("/") : LOCAL

  return name.startsWith(TAB_PREFIX) ? `${machine}:${name.slice(TAB_PREFIX.length)}` : null
}

const FEED_READ = "vibest.feed-read"

const readStore = (): Record<string, string[]> => {
  try {
    return JSON.parse(localStorage.getItem(FEED_READ) ?? "{}")
  } catch {
    return {}
  }
}

export const readReplies = (key: string): string[] => readStore()[key] ?? []

export const markRepliesRead = (key: string, ids: readonly string[]): string[] => {
  const store = readStore()
  const read = markRead(store[key] ?? [], ids)

  localStorage.setItem(FEED_READ, JSON.stringify({ ...store, [key]: read }))

  return read
}
