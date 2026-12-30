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

export const listOpen = (state: PanelState, tab: ListTab): PanelFile | null => state.lists?.open?.[tab] ?? null

export const listShown = (state: PanelState, tab: ListTab): boolean => !(state.lists?.hidden?.includes(tab) ?? false)

export const listBack = (state: PanelState, tab: ListTab): PanelState => {
  if (!state.lists?.open?.[tab]) return state

  const nextOpen = { ...state.lists.open }
  delete nextOpen[tab]

  return { ...state, lists: { open: nextOpen, hidden: state.lists.hidden ?? [] } }
}

export const toggleList = (state: PanelState, tab: ListTab): PanelState => {
  const current = state.lists?.hidden ?? []
  const hidden = current.includes(tab) ? current.filter((each) => each !== tab) : [...current, tab]

  return { ...state, lists: { open: state.lists?.open ?? {}, hidden } }
}

const validActive = (item: PanelItem): PanelItem => (isPanelTab(item) || Object(item) === item ? item : "overview")

const withoutEvidence = (file: PanelFile): PanelFile => {
  if (!file.evidence) return file

  const { evidence: _, ...plain } = file

  return plain
}

const restoreListPreview = (state: PanelState): PanelState => {
  const preview = state.preview
  const tab = preview ? listTabOf(preview) : null

  if (!preview || preview.evidence || tab === null) return state

  const wasActive = !isPanelTab(state.active) && sameFile(state.active, preview)
  const files = state.files.filter((file) => !sameFile(file, preview))
  const open = isPinnedTab(tab) || state.open.includes(tab) ? state.open : [...state.open, tab]
  const existing = state.lists?.open?.[tab]
  const nextOpen = existing ? (state.lists?.open ?? {}) : { ...state.lists?.open, [tab]: preview }

  return {
    ...state,
    open,
    files,
    preview: null,
    active: wasActive ? tab : state.active,
    lists: { open: nextOpen, hidden: state.lists?.hidden ?? [] },
  }
}

export const normalizePanels = (panels: Panels): Panels => {
  let changed = false
  const entries: [string, PanelState][] = []

  for (const [key, saved] of Object.entries(panels)) {
    const base: PanelState = {
      ...initial,
      ...saved,
      active: validActive(saved.active),
      open: openTabs(saved.open),
    }

    const next = restoreListPreview(base)

    if (next !== base) changed = true

    entries.push([key, next])
  }

  return changed ? Object.fromEntries(entries) : panels
}

export const projectPanel = (panels: Panels, key: string, hasRepository = (): boolean => false): PanelState => {
  const saved = panels[key]

  if (!saved) return hasRepository() ? { ...initial, open: [...initial.open, "prs"] } : initial

  return { ...initial, ...saved, active: validActive(saved.active), open: openTabs(saved.open) }
}

export const replacePanel = (panels: Panels, key: string, next: PanelState) => ({
  ...panels,
  [key]: next,
})

export const patchPanel = (panels: Panels, key: string, patch: Partial<PanelState>, hasRepository?: () => boolean) => ({
  ...panels,
  [key]: { ...projectPanel(panels, key, hasRepository), ...patch },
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
      if (!state.files.some((file) => sameFile(file, item))) {
        const lists: ListPages = { open: { ...state.lists?.open, [listTab]: item }, hidden: state.lists?.hidden ?? [] }

        return openItem({ ...state, lists }, listTab, true)
      }
    } else if (sameFile(listOpen(state, listTab), item)) {
      state = listBack(state, listTab)
    }
  }

  const { files, preview } = state
  const existing = files.find((file) => sameFile(file, item))
  const nextItem = keep ? withoutEvidence(item) : item

  if (existing)
    return {
      ...state,
      active: nextItem,
      files:
        nextItem.project || nextItem.issue || nextItem.pull || existing.evidence
          ? files.map((file) => (file === existing ? nextItem : file))
          : files,
      preview: keep && sameFile(nextItem, preview) ? null : preview,
    }

  return {
    ...state,
    active: nextItem,
    files: preview && !keep ? files.map((file) => (sameFile(file, preview) ? nextItem : file)) : [...files, nextItem],
    preview: keep ? preview : nextItem,
  }
}

export const selectItem = (state: PanelState, item: PanelItem): PanelState => {
  if (isPanelTab(item)) return openItem(state, item)

  const existing = state.files.find((file) => sameFile(file, item))

  if (existing) return { ...state, active: existing }

  return openItem(state, item, false)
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

  return next
    ? selectItem(rest, next)
    : openItem(rest, item.pull ? "prs" : item.issue ? "issues" : item.project ? "library" : "files")
}

export const openEvidence = (state: PanelState, item: PanelItem): PanelState => {
  if (isPanelTab(item)) return openItem(state, item)

  const { files, preview } = state
  const existing = files.find((file) => sameFile(file, item))

  if (existing) {
    const nextItem: PanelFile = existing.evidence ? { ...item, evidence: true } : withoutEvidence(item)

    return {
      ...state,
      active: nextItem,
      files:
        nextItem.project || nextItem.issue || nextItem.pull
          ? files.map((file) => (file === existing ? nextItem : file))
          : files,
      preview: existing.evidence && sameFile(existing, preview) ? nextItem : preview,
    }
  }

  const opened: PanelFile = { ...item, evidence: true }
  const hasPreview = preview !== null && files.some((file) => sameFile(file, preview))

  return {
    ...state,
    active: opened,
    files: hasPreview ? files.map((file) => (sameFile(file, preview) ? opened : file)) : [...files, opened],
    preview: opened,
  }
}

export const isKeptTab = (state: PanelState, item: PanelItem): boolean =>
  !isPanelTab(item) && state.files.some((file) => sameFile(file, item)) && !sameFile(item, state.preview)

export const showsItem = (state: PanelState, item: PanelItem): boolean => {
  if (isPanelTab(item)) return state.active === item

  if (!isPanelTab(state.active) && sameFile(state.active, item)) return true

  const tab = listTabOf(item)

  return tab !== null && state.active === tab && sameFile(listOpen(state, tab), item)
}

export const closeEvidence = (state: PanelState, item: PanelItem): PanelState => {
  if (isPanelTab(item) || !state.files.some((file) => sameFile(file, item))) return state

  const wasActive = !isPanelTab(state.active) && sameFile(state.active, item)
  const afterClose = sameFile(item, state.preview) ? closeItem(state, item) : state

  return wasActive ? openItem(afterClose, "overview") : afterClose
}

export const keepOnly = (state: PanelState, item: PanelItem): PanelState => {
  const kept = isPanelTab(item) ? item : withoutEvidence(item)

  return {
    ...state,
    active: kept,
    preview: null,
    open: pinnedFirst(isPanelTab(kept) ? [kept] : []),
    files: isPanelTab(kept) ? [] : [kept],
  }
}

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

  const lists: ListPages | undefined =
    listChanged && nextListPull
      ? { open: { ...state.lists?.open, prs: nextListPull }, hidden: state.lists?.hidden ?? [] }
      : state.lists

  return {
    ...state,
    files,
    preview: state.preview && update(state.preview),
    active: isPanelTab(state.active) ? state.active : update(state.active),
    ...(lists !== undefined && { lists }),
  }
}
