export const WORKING_SET_MAX = 12

export interface SessionWorkingEntry {
  readonly kind: "session"
  readonly machine: string
  readonly sessionId: string
  readonly title: string
  readonly projectKey: string
  readonly projectLabel: string
}

export interface TabWorkingEntry {
  readonly kind: "tab"
  readonly tabId: string
  readonly spaceId: string
  readonly title: string
}

export type WorkingEntry = SessionWorkingEntry | TabWorkingEntry

export interface WorkingSet {
  readonly entries: readonly WorkingEntry[]
  readonly activeKey: string | null
  readonly mru: readonly string[]
}

export interface LiveSessionMeta {
  readonly machine: string
  readonly sessionId: string
  readonly title: string
  readonly projectKey: string
  readonly projectLabel: string
}

export interface LiveTabMeta {
  readonly tabId: string
  readonly spaceId: string
  readonly title: string
}

export interface PruneWorkingSetInput {
  readonly sessions: readonly LiveSessionMeta[]
  readonly loadedSessionMachines: ReadonlySet<string>
  readonly tabs: readonly LiveTabMeta[]
  readonly loadedTabMachines: ReadonlySet<string>
  readonly localMachine: string
  readonly tabSessions?: ReadonlyMap<string, readonly LiveSessionMeta[]>
}

export interface CloseEntryResult {
  readonly next: WorkingSet
  readonly focus: WorkingEntry | null
}

interface StoredWorkingEntry {
  readonly kind?: string
  readonly machine?: string
  readonly sessionId?: string
  readonly title?: string
  readonly projectKey?: string
  readonly projectLabel?: string
  readonly tabId?: string
  readonly spaceId?: string
}

interface StoredWorkingSet {
  readonly entries?: readonly StoredWorkingEntry[]
  readonly activeKey?: string | null
  readonly mru?: readonly string[]
}

export const EMPTY_WORKING_SET: WorkingSet = { entries: [], activeKey: null, mru: [] }

export const sessionEntryKey = (machine: string, sessionId: string): string => `session:${machine}:${sessionId}`

export const tabEntryKey = (tabId: string): string => `tab:${tabId}`

export const entryKey = (entry: WorkingEntry): string =>
  entry.kind === "session" ? sessionEntryKey(entry.machine, entry.sessionId) : tabEntryKey(entry.tabId)

const mergeEntry = (prev: WorkingEntry, next: WorkingEntry): WorkingEntry => {
  if (prev.kind === "session" && next.kind === "session") {
    return {
      kind: "session",
      machine: prev.machine,
      sessionId: prev.sessionId,
      title: next.title || prev.title,
      projectKey: next.projectKey || prev.projectKey,
      projectLabel: next.projectLabel || prev.projectLabel,
    }
  }

  if (prev.kind === "tab" && next.kind === "tab") {
    return {
      kind: "tab",
      tabId: prev.tabId,
      spaceId: next.spaceId || prev.spaceId,
      title: next.title || prev.title,
    }
  }

  return next
}

const sameEntry = (a: WorkingEntry, b: WorkingEntry): boolean => {
  if (a.kind === "session" && b.kind === "session") {
    return (
      a.machine === b.machine &&
      a.sessionId === b.sessionId &&
      a.title === b.title &&
      a.projectKey === b.projectKey &&
      a.projectLabel === b.projectLabel
    )
  }

  if (a.kind === "tab" && b.kind === "tab") {
    return a.tabId === b.tabId && a.spaceId === b.spaceId && a.title === b.title
  }

  return false
}

export const workingSetsEqual = (a: WorkingSet, b: WorkingSet): boolean => {
  if (a.activeKey !== b.activeKey || a.entries.length !== b.entries.length || a.mru.length !== b.mru.length) {
    return false
  }

  for (let i = 0; i < a.entries.length; i += 1) {
    const left = a.entries[i]
    const right = b.entries[i]

    if (!left || !right || !sameEntry(left, right)) return false
  }

  for (let i = 0; i < a.mru.length; i += 1) {
    if (a.mru[i] !== b.mru[i]) return false
  }

  return true
}

const bumpMru = (mru: readonly string[], key: string, valid: ReadonlySet<string>): string[] => [
  key,
  ...mru.filter((k) => k !== key && valid.has(k)),
]

const evictionIndex = (entries: readonly WorkingEntry[], mru: readonly string[], keepKey: string): number => {
  const rank = new Map(mru.map((key, index) => [key, index]))
  let victim = -1
  let worstRank = -1

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]

    if (!entry) continue

    const key = entryKey(entry)

    if (key === keepKey) continue

    const mruIndex = rank.get(key)

    if (mruIndex === undefined) return i

    if (mruIndex > worstRank) {
      worstRank = mruIndex
      victim = i
    }
  }

  return victim
}

interface CappedEntries {
  readonly entries: WorkingEntry[]
  readonly mru: string[]
}

const capEntries = (
  entries: readonly WorkingEntry[],
  mru: readonly string[],
  keepKey: string,
  max: number,
): CappedEntries => {
  const limit = Math.max(1, max)
  const kept = [...entries]

  while (kept.length > limit) {
    const index = evictionIndex(kept, mru, keepKey)

    if (index === -1) break

    kept.splice(index, 1)
  }

  const valid = new Set(kept.map(entryKey))

  return { entries: kept, mru: mru.filter((k) => valid.has(k)) }
}

export const activateEntry = (set: WorkingSet, entry: WorkingEntry, max = WORKING_SET_MAX): WorkingSet => {
  const key = entryKey(entry)
  const existing = set.entries.findIndex((item) => entryKey(item) === key)

  const updated =
    existing === -1
      ? [...set.entries, entry]
      : set.entries.map((item, i) => (i === existing ? mergeEntry(item, entry) : item))

  const valid = new Set(updated.map(entryKey))
  const mru = bumpMru(set.mru, key, valid)
  const capped = capEntries(updated, mru, key, max)

  return { entries: capped.entries, activeKey: key, mru: capped.mru }
}

export const closeEntry = (set: WorkingSet, key: string): CloseEntryResult => {
  const index = set.entries.findIndex((item) => entryKey(item) === key)

  if (index === -1) return { next: set, focus: null }

  const entries = set.entries.filter((_, i) => i !== index)
  const valid = new Set(entries.map(entryKey))
  const mru = set.mru.filter((k) => k !== key && valid.has(k))

  if (set.activeKey !== key) {
    return { next: { entries, activeKey: set.activeKey, mru }, focus: null }
  }

  const neighbor = entries[Math.min(index, entries.length - 1)] ?? null

  if (neighbor === null) return { next: EMPTY_WORKING_SET, focus: null }

  const nextKey = entryKey(neighbor)

  return {
    next: { entries, activeKey: nextKey, mru: bumpMru(mru, nextKey, valid) },
    focus: neighbor,
  }
}

export const previousEntry = (set: WorkingSet): WorkingEntry | null => {
  if (set.entries.length < 2) return null

  const byKey = new Map(set.entries.map((entry) => [entryKey(entry), entry]))

  for (const key of set.mru) {
    if (key === set.activeKey) continue

    const match = byKey.get(key)

    if (match) return match
  }

  return set.entries.find((entry) => entryKey(entry) !== set.activeKey) ?? null
}

export const entryAtIndex = (set: WorkingSet, oneBasedIndex: number): WorkingEntry | null => {
  if (oneBasedIndex < 1) return null

  return set.entries[oneBasedIndex - 1] ?? null
}

export const tabMachineOf = (tabId: string, localMachine: string): string => {
  const slash = tabId.indexOf("/")

  return slash > 0 ? tabId.slice(0, slash) : localMachine
}

export const shouldRecordEntry = (
  entry: WorkingEntry,
  settledSessionMachines: ReadonlySet<string>,
  localMachine: string,
): boolean => {
  if (entry.kind === "session") return true

  return settledSessionMachines.has(tabMachineOf(entry.tabId, localMachine))
}

const sessionFromLive = (live: LiveSessionMeta): SessionWorkingEntry => ({
  kind: "session",
  machine: live.machine,
  sessionId: live.sessionId,
  title: live.title,
  projectKey: live.projectKey,
  projectLabel: live.projectLabel,
})

const remapMru = (mru: readonly string[], remap: ReadonlyMap<string, string>, valid: ReadonlySet<string>): string[] => {
  const seen = new Set<string>()
  const next: string[] = []

  for (const key of mru) {
    const mapped = remap.get(key) ?? key

    if (!valid.has(mapped) || seen.has(mapped)) continue

    seen.add(mapped)
    next.push(mapped)
  }

  return next
}

export const pruneWorkingSet = (set: WorkingSet, live: PruneWorkingSetInput): WorkingSet => {
  const liveSessions = new Map(live.sessions.map((s) => [sessionEntryKey(s.machine, s.sessionId), s]))
  const liveTabs = new Map(live.tabs.map((t) => [t.tabId, t]))
  const survivingSessions = new Set<string>()

  for (const entry of set.entries) {
    if (entry.kind !== "session") continue

    const key = sessionEntryKey(entry.machine, entry.sessionId)

    if (liveSessions.has(key) || !live.loadedSessionMachines.has(entry.machine)) survivingSessions.add(key)
  }

  const remap = new Map<string, string>()
  const emitted = new Set<string>()
  const entries: WorkingEntry[] = []

  for (const entry of set.entries) {
    if (entry.kind === "session") {
      const key = sessionEntryKey(entry.machine, entry.sessionId)

      if (emitted.has(key)) continue

      const match = liveSessions.get(key)

      if (match) {
        emitted.add(key)
        entries.push({
          kind: "session",
          machine: entry.machine,
          sessionId: entry.sessionId,
          title: match.title || entry.title,
          projectKey: match.projectKey || entry.projectKey,
          projectLabel: match.projectLabel || entry.projectLabel,
        })
      } else if (!live.loadedSessionMachines.has(entry.machine)) {
        emitted.add(key)
        entries.push(entry)
      }

      continue
    }

    const tabKey = tabEntryKey(entry.tabId)
    const hosted = live.tabSessions?.get(entry.tabId)

    if (hosted && hosted.length > 0) {
      const target = hosted.find((s) => survivingSessions.has(sessionEntryKey(s.machine, s.sessionId))) ?? hosted[0]

      if (target) {
        const targetKey = sessionEntryKey(target.machine, target.sessionId)

        remap.set(tabKey, targetKey)

        if (!survivingSessions.has(targetKey) && !emitted.has(targetKey)) {
          survivingSessions.add(targetKey)
          emitted.add(targetKey)
          entries.push(sessionFromLive(target))
        }

        continue
      }
    }

    if (emitted.has(tabKey)) continue

    const match = liveTabs.get(entry.tabId)

    if (match) {
      emitted.add(tabKey)
      entries.push({
        kind: "tab",
        tabId: entry.tabId,
        spaceId: match.spaceId || entry.spaceId,
        title: match.title || entry.title,
      })
    } else if (!live.loadedTabMachines.has(tabMachineOf(entry.tabId, live.localMachine))) {
      emitted.add(tabKey)
      entries.push(entry)
    }
  }

  const valid = new Set(entries.map(entryKey))
  const mru = remapMru(set.mru, remap, valid)
  const mappedActive = set.activeKey !== null ? (remap.get(set.activeKey) ?? set.activeKey) : null

  const activeKey =
    mappedActive !== null && valid.has(mappedActive)
      ? mappedActive
      : (mru[0] ?? (entries[0] ? entryKey(entries[0]) : null))

  return { entries, activeKey, mru }
}

const normalizeStoredEntry = (item: StoredWorkingEntry | null | undefined): WorkingEntry | null => {
  if (!item) return null

  if (item.kind === "session" && item.machine && item.sessionId) {
    return {
      kind: "session",
      machine: String(item.machine),
      sessionId: String(item.sessionId),
      title: String(item.title ?? ""),
      projectKey: String(item.projectKey ?? ""),
      projectLabel: String(item.projectLabel ?? ""),
    }
  }

  if (item.kind === "tab" && item.tabId) {
    return {
      kind: "tab",
      tabId: String(item.tabId),
      spaceId: String(item.spaceId ?? ""),
      title: String(item.title ?? ""),
    }
  }

  return null
}

export const parseWorkingSet = (raw: string | null | undefined, max = WORKING_SET_MAX): WorkingSet => {
  if (!raw) return EMPTY_WORKING_SET

  let parsed: StoredWorkingSet | null = null

  try {
    parsed = JSON.parse(raw)
  } catch {
    return EMPTY_WORKING_SET
  }

  if (!parsed || !Array.isArray(parsed.entries)) return EMPTY_WORKING_SET

  const seen = new Set<string>()
  const entries: WorkingEntry[] = []

  for (const rawItem of parsed.entries) {
    const entry = normalizeStoredEntry(rawItem)

    if (!entry) continue

    const key = entryKey(entry)

    if (seen.has(key)) continue

    seen.add(key)
    entries.push(entry)
  }

  const rawMru = Array.isArray(parsed.mru) ? parsed.mru.map(String) : []
  const mru = [...new Set(rawMru.filter((k) => seen.has(k)))]
  const candidateActive = parsed.activeKey ? String(parsed.activeKey) : null
  const activeKey = candidateActive && seen.has(candidateActive) ? candidateActive : (mru[0] ?? null)
  const capped = capEntries(entries, mru, activeKey ?? "", max)
  const keptKeys = new Set(capped.entries.map(entryKey))

  return {
    entries: capped.entries,
    activeKey: activeKey && keptKeys.has(activeKey) ? activeKey : (capped.mru[0] ?? null),
    mru: capped.mru,
  }
}

export const serializeWorkingSet = (set: WorkingSet): string => JSON.stringify(set)
