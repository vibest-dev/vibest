import type { PullState } from "./github-pull.ts"
import { type ListTab, listTabOf, type PanelFile, sameFile } from "./panel-file.ts"
import {
  ALL_TABS,
  closeTab,
  type InspectorTab,
  isPinnedTab,
  openTabs,
  type PanelTab,
  pinnedFirst,
} from "./panel-tabs.ts"

export type IssuesView = "board" | "list"

export type PanelItem = PanelTab | PanelFile

export const isPanelTab = (item: PanelItem): item is PanelTab => ALL_TABS.some((tab) => tab === item)

export const isListTab = (tab: PanelTab): tab is ListTab => tab === "issues" || tab === "prs" || tab === "library"

export interface PanelBadges {
  readonly agents: number
  readonly issues: number
}

export interface ListPages {
  readonly open?: Readonly<Partial<Record<ListTab, PanelFile>>>
  readonly hidden?: readonly ListTab[]
}

export interface PanelState {
  readonly badges: PanelBadges
  readonly open: readonly PanelTab[]
  readonly files: readonly PanelFile[]
  readonly preview: PanelFile | null
  readonly active: PanelItem
  readonly issuesView: IssuesView
  readonly flipped: readonly string[]
  readonly filesTreeOpen: boolean
  readonly changesListHidden?: boolean
  readonly lists?: ListPages
  readonly mdSource: boolean
}

export type Panels = Readonly<Record<string, PanelState>>

const initial: PanelState = {
  badges: { agents: 0, issues: 0 },
  open: openTabs([]),
  files: [],
  preview: null,
  active: "overview",
  issuesView: "board",
  flipped: [],
  filesTreeOpen: true,
  mdSource: false,
}

const LIST_TABS: readonly ListTab[] = ["issues", "prs", "library"]

const compactLists = (
  open: Readonly<Partial<Record<ListTab, PanelFile>>> | undefined,
  hidden: readonly ListTab[] | undefined,
): ListPages | undefined => {
  const cleanedOpen: Partial<Record<ListTab, PanelFile>> = {}
  let hasOpen = false

  if (open) {
    for (const tab of LIST_TABS) {
      const file = open[tab]

      if (file !== undefined) {
        cleanedOpen[tab] = file
        hasOpen = true
      }
    }
  }

  const cleanedHidden = hidden && hidden.length > 0 ? [...new Set(hidden)] : undefined

  if (!hasOpen && !cleanedHidden) return undefined

  if (hasOpen && cleanedHidden) return { open: cleanedOpen, hidden: cleanedHidden }

  if (hasOpen) return { open: cleanedOpen }

  if (cleanedHidden) return { hidden: cleanedHidden }

  return undefined
}

const withLists = (state: PanelState, lists: ListPages | undefined): PanelState => {
  if (lists === undefined) {
    const rest = { ...state }
    delete rest.lists

    return rest
  }

  return { ...state, lists }
}

export const listOpen = (state: PanelState, tab: ListTab): PanelFile | null => state.lists?.open?.[tab] ?? null

export const listShown = (state: PanelState, tab: ListTab): boolean => !(state.lists?.hidden?.includes(tab) ?? false)

export const listBack = (state: PanelState, tab: ListTab): PanelState => {
  if (!state.lists?.open?.[tab]) return state

  const nextOpen = { ...state.lists.open }
  delete nextOpen[tab]

  return withLists(state, compactLists(nextOpen, state.lists.hidden))
}

export const toggleList = (state: PanelState, tab: ListTab): PanelState => {
  const current = state.lists?.hidden ?? []
  const hidden = current.includes(tab) ? current.filter((each) => each !== tab) : [...current, tab]

  return withLists(state, compactLists(state.lists?.open, hidden))
}

const validActive = (item: PanelItem): PanelItem => (isPanelTab(item) || Object(item) === item ? item : "overview")

const restoreListPreview = (state: PanelState): PanelState => {
  const preview = state.preview
  const tab = preview ? listTabOf(preview) : null

  if (!preview || tab === null) return state

  const wasActive = !isPanelTab(state.active) && sameFile(state.active, preview)
  const files = state.files.filter((file) => !sameFile(file, preview))
  const open = isPinnedTab(tab) || state.open.includes(tab) ? state.open : [...state.open, tab]
  const existing = state.lists?.open?.[tab]
  const nextOpen = existing ? state.lists?.open : { ...state.lists?.open, [tab]: preview }
  const lists = compactLists(nextOpen, state.lists?.hidden)

  return withLists(
    {
      ...state,
      open,
      files,
      preview: null,
      active: wasActive ? tab : state.active,
    },
    lists,
  )
}

export const projectPanel = (panels: Panels, key: string): PanelState => {
  const saved = panels[key]

  if (!saved) return initial

  return restoreListPreview({ ...initial, ...saved, active: validActive(saved.active), open: openTabs(saved.open) })
}

export const patchPanel = (panels: Panels, key: string, patch: Partial<PanelState>) => ({
  ...panels,
  [key]: { ...projectPanel(panels, key), ...patch },
})

export const visibleDoc = (state: PanelState): PanelFile | null => (isPanelTab(state.active) ? null : state.active)

export const visibleFile = (state: PanelState): PanelFile | null => {
  const doc = visibleDoc(state)

  return doc && !doc.pull && !doc.issue ? doc : null
}

export const isInspectorTab = (item: PanelItem): item is InspectorTab =>
  isPanelTab(item) && item !== "files" && item !== "changes" && item !== "prs"

export const panelChild = (active: PanelItem): string => {
  if (isInspectorTab(active)) return "agents"

  if (isPanelTab(active)) return active

  if (active.pull) return "prs"

  if (active.issue) return "agents"

  return "files"
}

export const openItem = (state: PanelState, item: PanelItem, keep = false): PanelState => {
  if (isPanelTab(item))
    return {
      ...state,
      active: item,
      open: isPinnedTab(item) || state.open.includes(item) ? state.open : [...state.open, item],
    }

  const listTab = listTabOf(item)

  if (listTab !== null) {
    if (!keep) {
      const lists = compactLists({ ...state.lists?.open, [listTab]: item }, state.lists?.hidden)

      return openItem(withLists(state, lists), listTab, true)
    }

    if (sameFile(listOpen(state, listTab), item)) state = listBack(state, listTab)
  }

  const { files, preview } = state
  const existing = files.find((file) => sameFile(file, item))

  if (existing)
    return {
      ...state,
      active: item,
      files: item.project || item.issue ? files.map((file) => (file === existing ? item : file)) : files,
      preview: keep && sameFile(item, preview) ? null : preview,
    }

  return {
    ...state,
    active: item,
    files: preview && !keep ? files.map((file) => (sameFile(file, preview) ? item : file)) : [...files, item],
    preview: keep ? preview : item,
  }
}

export const clickTab = (state: PanelState, tab: PanelTab, visible = true): PanelState => {
  if (visible && state.active === tab && isListTab(tab)) return listBack(state, tab)

  return openItem(state, tab)
}

export const closeItem = (state: PanelState, item: PanelItem): PanelState => {
  if (isPanelTab(item)) {
    const cleared = isListTab(item) ? listBack(state, item) : state
    const { open, next } = closeTab(cleared.open, item)

    return { ...cleared, open, active: item === cleared.active && next !== null ? next : cleared.active }
  }

  const at = state.files.findIndex((file) => sameFile(file, item))
  const files = state.files.filter((file) => !sameFile(file, item))
  const rest = { ...state, files, preview: sameFile(item, state.preview) ? null : state.preview }

  if (!sameFile(item, visibleDoc(state))) return rest
  const next = files[Math.min(at, files.length - 1)]

  return openItem(rest, next ?? (item.pull ? "prs" : item.issue ? "issues" : item.project ? "library" : "files"))
}

export const keepOnly = (state: PanelState, item: PanelItem): PanelState => ({
  ...state,
  active: item,
  preview: null,
  open: pinnedFirst(isPanelTab(item) ? [item] : []),
  files: isPanelTab(item) ? [] : [item],
})

export const withPullStates = (state: PanelState, states: ReadonlyMap<string, PullState>): PanelState => {
  const update = (file: PanelFile): PanelFile => {
    const next = file.pull ? states.get(file.path) : undefined

    return file.pull && next && next !== file.pull.state ? { ...file, pull: { ...file.pull, state: next } } : file
  }

  const files = state.files.map(update)
  const listPull = state.lists?.open?.prs
  const nextListPull = listPull ? update(listPull) : undefined
  const listChanged = nextListPull !== listPull

  if (!listChanged && files.every((file, i) => file === state.files[i])) return state

  const lists =
    listChanged && nextListPull
      ? compactLists({ ...state.lists?.open, prs: nextListPull }, state.lists?.hidden)
      : state.lists

  return withLists(
    {
      ...state,
      files,
      preview: state.preview && update(state.preview),
      active: isPanelTab(state.active) ? state.active : update(state.active),
    },
    lists,
  )
}
