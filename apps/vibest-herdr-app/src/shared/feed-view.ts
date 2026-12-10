import { TAB_PREFIX } from "./project-space.ts"
import { liveSessionKeys, markRead } from "./turn-replies.ts"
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

type ReadStore = Readonly<Record<string, readonly string[]>>

const parseReadStore = (raw: string): ReadStore => {
  try {
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

interface KnownReadStore {
  readonly raw: string
  readonly store: ReadStore
}

const readStore = ((): (() => ReadStore) => {
  let known: KnownReadStore = { raw: "{}", store: {} }

  return () => {
    const raw = localStorage.getItem(FEED_READ) ?? "{}"

    if (raw !== known.raw) known = { raw, store: parseReadStore(raw) }

    return known.store
  }
})()

export const readReplies = (key: string): readonly string[] => readStore()[key] ?? []

export const markRepliesRead = (key: string, ids: readonly string[], loaded: readonly string[]): string[] => {
  const store = readStore()
  const read = markRead(store[key] ?? [], ids, loaded)

  localStorage.setItem(FEED_READ, JSON.stringify({ ...store, [key]: read }))

  return read
}

export const pruneFeedSessions = (live: ReadonlySet<string>, loadedMachines: ReadonlySet<string>): void => {
  const shown = viewState.feedSessions.get()
  const stillShown = liveSessionKeys(shown, live, loadedMachines)

  if (stillShown.length !== shown.length) viewState.feedSessions.set(stillShown)

  const store = readStore()
  const marked = Object.keys(store)
  const stillMarked = liveSessionKeys(marked, live, loadedMachines)

  if (stillMarked.length !== marked.length) {
    localStorage.setItem(FEED_READ, JSON.stringify(Object.fromEntries(stillMarked.map((key) => [key, store[key]]))))
  }
}
