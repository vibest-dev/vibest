import { sameSession, sessionKey, type SessionRef } from "./vibest-model.ts"

export const PROJECT_TABS_MAX = 12

export interface SessionTabEntry extends SessionRef {
  readonly kind: "session"
  readonly title: string
  readonly name?: string
  readonly topLevel: boolean
  readonly running: boolean
}

export type ProjectTabEntry = SessionTabEntry

export interface ProjectTabList {
  readonly entries: readonly ProjectTabEntry[]
  readonly activeKey: string | null
  readonly mru: readonly string[]
}

export interface ProjectTabsState {
  readonly byProject: Readonly<Record<string, ProjectTabList>>
}

export interface LiveProjectSession extends SessionRef {
  readonly projectKey: string
  readonly title: string
  readonly isTop: boolean
  readonly running: boolean
  readonly parentId: string | null
  readonly parentEnvironmentId?: string
}

export interface PruneProjectTabsInput {
  readonly sessions: readonly LiveProjectSession[]
  readonly pendingEnvironments: ReadonlySet<string> | null
  readonly downEnvironments: ReadonlySet<string>
}

export interface CloseProjectTabResult {
  readonly next: ProjectTabsState
  readonly focus: ProjectTabEntry | null
}

interface StoredTabEntry {
  readonly kind?: string
  readonly environmentId?: string
  readonly sessionId?: string
  readonly title?: string
  readonly name?: string
  readonly topLevel?: boolean
  readonly running?: boolean
}

interface StoredProjectTabList {
  readonly entries?: readonly StoredTabEntry[]
  readonly activeKey?: string | null
  readonly mru?: readonly string[]
}

interface StoredProjectTabsState {
  readonly byProject?: Readonly<Record<string, StoredProjectTabList | undefined>>
}

interface CappedEntries {
  readonly entries: ProjectTabEntry[]
  readonly mru: string[]
}

export const EMPTY_PROJECT_TAB_LIST: ProjectTabList = { entries: [], activeKey: null, mru: [] }

export const EMPTY_PROJECT_TABS: ProjectTabsState = { byProject: {} }

export const sessionTabKey = (ref: SessionRef): string => `session:${sessionKey(ref)}`

export const entryTabKey = (entry: ProjectTabEntry): string => sessionTabKey(entry)

export const sessionTabLabel = (
  entry: Pick<SessionTabEntry, "sessionId" | "title" | "name">,
  liveTitle?: string | null,
): string => entry.name || liveTitle || entry.title || entry.sessionId

export const isClosableEntry = (entry: ProjectTabEntry): boolean => !(entry.topLevel && entry.running)

export const projectTabList = (state: ProjectTabsState, projectKey: string): ProjectTabList =>
  state.byProject[projectKey] ?? EMPTY_PROJECT_TAB_LIST

const sameEntry = (a: ProjectTabEntry, b: ProjectTabEntry): boolean =>
  sameSession(a, b) &&
  a.title === b.title &&
  (a.name ?? "") === (b.name ?? "") &&
  a.topLevel === b.topLevel &&
  a.running === b.running

const sameList = (a: ProjectTabList, b: ProjectTabList): boolean => {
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

export const projectTabsEqual = (a: ProjectTabsState, b: ProjectTabsState): boolean => {
  const keysA = Object.keys(a.byProject)
  const keysB = Object.keys(b.byProject)

  if (keysA.length !== keysB.length) return false

  for (const key of keysA) {
    const left = a.byProject[key]
    const right = b.byProject[key]

    if (!left || !right || !sameList(left, right)) return false
  }

  return true
}

const bumpMru = (mru: readonly string[], key: string, valid: ReadonlySet<string>): string[] => [
  key,
  ...mru.filter((k) => k !== key && valid.has(k)),
]

const evictionIndex = (entries: readonly ProjectTabEntry[], mru: readonly string[], keepKey: string): number => {
  const rank = new Map(mru.map((key, index) => [key, index]))
  let victim = -1
  let worstRank = -1

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]

    if (!entry || !isClosableEntry(entry)) continue

    const key = entryTabKey(entry)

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

const capEntries = (
  entries: readonly ProjectTabEntry[],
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

  const valid = new Set(kept.map(entryTabKey))

  return { entries: kept, mru: mru.filter((k) => valid.has(k)) }
}

const isTopLevelSession = (entry: ProjectTabEntry): boolean => entry.topLevel

const orderTopsFirst = (entries: readonly ProjectTabEntry[]): ProjectTabEntry[] => [
  ...entries.filter(isTopLevelSession),
  ...entries.filter((entry) => !isTopLevelSession(entry)),
]

const withOptionalName = (entry: Omit<SessionTabEntry, "name">, name: string | undefined): SessionTabEntry => {
  const clean = name?.trim() ?? ""

  return clean === "" ? entry : { ...entry, name: clean }
}

const mergeEntry = (prev: ProjectTabEntry, next: ProjectTabEntry): ProjectTabEntry =>
  withOptionalName(
    {
      kind: "session",
      environmentId: prev.environmentId,
      sessionId: prev.sessionId,
      title: next.title || prev.title,
      topLevel: next.topLevel,
      running: next.running,
    },
    next.name ?? prev.name,
  )

export const renameProjectTab = (
  state: ProjectTabsState,
  projectKey: string,
  key: string,
  name: string | null,
): ProjectTabsState => {
  const list = projectTabList(state, projectKey)
  const index = list.entries.findIndex((item) => entryTabKey(item) === key)
  const current = index === -1 ? undefined : list.entries[index]

  if (!current) return state

  const nextEntry = withOptionalName(
    {
      kind: current.kind,
      environmentId: current.environmentId,
      sessionId: current.sessionId,
      title: current.title,
      topLevel: current.topLevel,
      running: current.running,
    },
    name ?? undefined,
  )

  if (sameEntry(current, nextEntry)) return state

  const entries = list.entries.map((item, i) => (i === index ? nextEntry : item))

  return withProjectList(state, projectKey, { ...list, entries })
}

const withProjectList = (state: ProjectTabsState, projectKey: string, list: ProjectTabList): ProjectTabsState => {
  if (list.entries.length === 0) {
    const { [projectKey]: _removed, ...rest } = state.byProject

    return { byProject: rest }
  }

  return { byProject: { ...state.byProject, [projectKey]: list } }
}

export const activateProjectTab = (
  state: ProjectTabsState,
  projectKey: string,
  entry: ProjectTabEntry,
  max = PROJECT_TABS_MAX,
): ProjectTabsState => {
  if (!projectKey) return state

  const list = projectTabList(state, projectKey)
  const key = entryTabKey(entry)
  const existing = list.entries.findIndex((item) => entryTabKey(item) === key)

  const updated = orderTopsFirst(
    existing === -1
      ? [...list.entries, entry]
      : list.entries.map((item, i) => (i === existing ? mergeEntry(item, entry) : item)),
  )

  const valid = new Set(updated.map(entryTabKey))
  const mru = bumpMru(list.mru, key, valid)
  const capped = capEntries(updated, mru, key, max)

  return withProjectList(state, projectKey, { entries: capped.entries, activeKey: key, mru: capped.mru })
}

export const closeProjectTab = (state: ProjectTabsState, projectKey: string, key: string): CloseProjectTabResult => {
  const list = projectTabList(state, projectKey)
  const index = list.entries.findIndex((item) => entryTabKey(item) === key)
  const target = index === -1 ? undefined : list.entries[index]

  if (!target || !isClosableEntry(target)) return { next: state, focus: null }

  const entries = list.entries.filter((_, i) => i !== index)
  const valid = new Set(entries.map(entryTabKey))
  const mru = list.mru.filter((k) => k !== key && valid.has(k))

  if (list.activeKey !== key) {
    return {
      next: withProjectList(state, projectKey, { entries, activeKey: list.activeKey, mru }),
      focus: null,
    }
  }

  const neighbor = entries[Math.min(index, entries.length - 1)] ?? null

  if (neighbor === null) {
    return { next: withProjectList(state, projectKey, EMPTY_PROJECT_TAB_LIST), focus: null }
  }

  const nextKey = entryTabKey(neighbor)

  return {
    next: withProjectList(state, projectKey, { entries, activeKey: nextKey, mru: bumpMru(mru, nextKey, valid) }),
    focus: neighbor,
  }
}

export const previousProjectTab = (state: ProjectTabsState, projectKey: string): ProjectTabEntry | null => {
  const list = projectTabList(state, projectKey)

  if (list.entries.length < 2) return null

  const byKey = new Map(list.entries.map((entry) => [entryTabKey(entry), entry]))

  for (const key of list.mru) {
    if (key === list.activeKey) continue

    const match = byKey.get(key)

    if (match) return match
  }

  return list.entries.find((entry) => entryTabKey(entry) !== list.activeKey) ?? null
}

export const lastActiveProjectTab = (
  state: ProjectTabsState,
  projectKey: string,
  environmentId?: string,
): ProjectTabEntry | null => {
  const list = projectTabList(state, projectKey)
  const fits = (entry: ProjectTabEntry): boolean => environmentId === undefined || entry.environmentId === environmentId

  if (list.entries.length === 0) return null

  const byKey = new Map(list.entries.map((entry) => [entryTabKey(entry), entry]))

  if (list.activeKey !== null) {
    const active = byKey.get(list.activeKey)

    if (active && fits(active)) return active
  }

  for (const key of list.mru) {
    const match = byKey.get(key)

    if (match && fits(match)) return match
  }

  return list.entries.find(fits) ?? null
}

export const projectTabAtIndex = (
  state: ProjectTabsState,
  projectKey: string,
  oneBasedIndex: number,
): ProjectTabEntry | null => {
  if (oneBasedIndex < 1) return null

  return projectTabList(state, projectKey).entries[oneBasedIndex - 1] ?? null
}

export const findProjectForSession = (state: ProjectTabsState, ref: SessionRef | null): string | null => {
  for (const [projectKey, list] of Object.entries(state.byProject)) {
    if (list.entries.some((entry) => ref !== null && sameSession(entry, ref))) return projectKey
  }

  return null
}

export const pruneProjectTabs = (state: ProjectTabsState, live: PruneProjectTabsInput): ProjectTabsState => {
  const liveByKey = new Map(live.sessions.map((s) => [sessionTabKey(s), s]))
  const topsByProject = new Map<string, LiveProjectSession[]>()

  for (const session of live.sessions) {
    if (!session.isTop || !session.running || live.downEnvironments.has(session.environmentId)) continue

    const list = topsByProject.get(session.projectKey) ?? []

    list.push(session)
    topsByProject.set(session.projectKey, list)
  }

  const allProjects = new Set([...Object.keys(state.byProject), ...topsByProject.keys()])
  const nextByProject: Record<string, ProjectTabList> = {}

  for (const projectKey of allProjects) {
    const list = state.byProject[projectKey] ?? EMPTY_PROJECT_TAB_LIST
    const topEntries: ProjectTabEntry[] = []
    const extraEntries: ProjectTabEntry[] = []
    const seen = new Set<string>()
    let nestedUnder: { readonly environmentId: string; readonly parentId: string } | null = null

    for (const entry of list.entries) {
      const key = entryTabKey(entry)

      if (seen.has(key)) continue

      if (live.downEnvironments.has(entry.environmentId)) {
        seen.add(key)

        const unreachable: SessionTabEntry = { ...entry, running: false }

        if (entry.topLevel) topEntries.push(unreachable)
        else extraEntries.push(unreachable)

        continue
      }

      const match = liveByKey.get(key)

      if (match) {
        if (match.projectKey !== projectKey || !match.running) continue

        seen.add(key)

        const refreshed: SessionTabEntry = withOptionalName(
          {
            kind: "session",
            environmentId: entry.environmentId,
            sessionId: entry.sessionId,
            title: match.title || entry.title,
            topLevel: match.isTop,
            running: match.running,
          },
          entry.name,
        )

        if (refreshed.topLevel) topEntries.push(refreshed)
        else if (entry.topLevel) {
          if (list.activeKey === key && match.parentId !== null) {
            nestedUnder = { environmentId: match.parentEnvironmentId ?? entry.environmentId, parentId: match.parentId }
          }
        } else extraEntries.push(refreshed)
      } else if (live.pendingEnvironments === null || live.pendingEnvironments.has(entry.environmentId)) {
        seen.add(key)

        if (entry.topLevel) topEntries.push(entry)
        else extraEntries.push(entry)
      }
    }

    const tops = topsByProject.get(projectKey) ?? []
    const order = new Map(tops.map((top, index) => [sessionTabKey(top), index]))

    for (const [at, top] of tops.entries()) {
      const key = sessionTabKey(top)

      if (seen.has(key)) continue

      seen.add(key)

      const entry: SessionTabEntry = {
        kind: "session",
        environmentId: top.environmentId,
        sessionId: top.sessionId,
        title: top.title,
        topLevel: true,
        running: true,
      }

      const before = topEntries.findIndex((tab) => {
        const other = order.get(entryTabKey(tab))

        return other !== undefined && other > at
      })

      if (before === -1) topEntries.push(entry)
      else topEntries.splice(before, 0, entry)
    }

    const entries = [...topEntries, ...extraEntries]

    if (entries.length === 0) continue

    const valid = new Set(entries.map(entryTabKey))
    const mru = list.mru.filter((k) => valid.has(k))

    const parentKey =
      nestedUnder === null
        ? null
        : sessionTabKey({ environmentId: nestedUnder.environmentId, sessionId: nestedUnder.parentId })

    const activeKey =
      parentKey !== null && valid.has(parentKey)
        ? parentKey
        : list.activeKey !== null && valid.has(list.activeKey)
          ? list.activeKey
          : (mru[0] ?? (entries[0] ? entryTabKey(entries[0]) : null))

    nextByProject[projectKey] = { entries, activeKey, mru }
  }

  return { byProject: nextByProject }
}

const normalizeList = (raw: StoredProjectTabList | undefined, max: number): ProjectTabList | null => {
  if (!raw || !Array.isArray(raw.entries)) return null

  const seen = new Set<string>()
  const entries: ProjectTabEntry[] = []

  for (const item of raw.entries) {
    if (
      !item ||
      item.kind !== "session" ||
      !item.environmentId ||
      !item.sessionId ||
      item.topLevel === undefined ||
      item.running === undefined
    ) {
      continue
    }

    const entry: SessionTabEntry = withOptionalName(
      {
        kind: "session",
        environmentId: String(item.environmentId),
        sessionId: String(item.sessionId),
        title: String(item.title ?? ""),
        topLevel: item.topLevel,
        running: item.running,
      },
      item.name === undefined ? undefined : String(item.name),
    )

    const key = entryTabKey(entry)

    if (seen.has(key)) continue

    seen.add(key)
    entries.push(entry)
  }

  if (entries.length === 0) return null

  const ordered = orderTopsFirst(entries)
  const rawMru = Array.isArray(raw.mru) ? raw.mru.map(String) : []

  const mru = [...new Set(rawMru.filter((k) => seen.has(k)))]
  const storedActive = String(raw.activeKey ?? "")
  const activeKey = seen.has(storedActive) ? storedActive : (mru[0] ?? null)
  const capped = capEntries(ordered, mru, activeKey ?? "", max)
  const keptKeys = new Set(capped.entries.map(entryTabKey))

  return {
    entries: capped.entries,
    activeKey: activeKey && keptKeys.has(activeKey) ? activeKey : (capped.mru[0] ?? null),
    mru: capped.mru,
  }
}

export const parseProjectTabs = (raw: string | null | undefined, max = PROJECT_TABS_MAX): ProjectTabsState => {
  if (!raw) return EMPTY_PROJECT_TABS

  let parsed: StoredProjectTabsState | null = null

  try {
    parsed = JSON.parse(raw)
  } catch {
    return EMPTY_PROJECT_TABS
  }

  if (!parsed || !parsed.byProject) return EMPTY_PROJECT_TABS

  const byProject: Record<string, ProjectTabList> = {}

  for (const [projectKey, list] of Object.entries(parsed.byProject)) {
    if (!projectKey) continue

    const normalized = normalizeList(list, max)

    if (normalized) byProject[projectKey] = normalized
  }

  return { byProject }
}

export const serializeProjectTabs = (state: ProjectTabsState): string => JSON.stringify(state)
