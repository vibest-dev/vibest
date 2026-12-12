import { liveSessionKeys, markRead } from "./turn-replies.ts"
import type { VibestSession } from "./vibest-model.ts"

export const sessionKey = (s: VibestSession): string => `${s.machine}:${s.session.sessionId}`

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
  const store = readStore()
  const marked = Object.keys(store)
  const stillMarked = liveSessionKeys(marked, live, loadedMachines)

  if (stillMarked.length !== marked.length) {
    localStorage.setItem(FEED_READ, JSON.stringify(Object.fromEntries(stillMarked.map((key) => [key, store[key]]))))
  }
}
