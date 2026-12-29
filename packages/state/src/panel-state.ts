import type { PullState } from "./github-pull.ts"
import { type PanelFile, sameFile } from "./panel-file.ts"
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

export interface PanelBadges {
  readonly agents: number
  readonly issues: number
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

const validActive = (item: PanelItem): PanelItem => (isPanelTab(item) || Object(item) === item ? item : "overview")

export const projectPanel = (panels: Panels, key: string): PanelState => {
  const saved = panels[key]

  return saved ? { ...initial, ...saved, active: validActive(saved.active), open: openTabs(saved.open) } : initial
}

export const patchPanel = (panels: Panels, key: string, patch: Partial<PanelState>) => ({
  ...panels,
  [key]: { ...projectPanel(panels, key), ...patch },
})

export const visibleDoc = (state: PanelState): PanelFile | null => (isPanelTab(state.active) ? null : state.active)

export const visibleFile = (state: PanelState): PanelFile | null => {
  const doc = visibleDoc(state)

  return doc?.pull ? null : doc
}

export const isInspectorTab = (item: PanelItem): item is InspectorTab =>
  isPanelTab(item) && item !== "files" && item !== "changes" && item !== "prs"

export const panelChild = (active: PanelItem): string =>
  isInspectorTab(active) ? "agents" : isPanelTab(active) ? active : active.pull ? "prs" : "files"

export const openItem = (state: PanelState, item: PanelItem, keep = false): PanelState => {
  if (isPanelTab(item))
    return {
      ...state,
      active: item,
      open: isPinnedTab(item) || state.open.includes(item) ? state.open : [...state.open, item],
    }

  const { files, preview } = state
  const existing = files.find((file) => sameFile(file, item))

  if (existing)
    return {
      ...state,
      active: item,
      files: item.project ? files.map((file) => (file === existing ? item : file)) : files,
      preview: keep && sameFile(item, preview) ? null : preview,
    }

  return {
    ...state,
    active: item,
    files: preview && !keep ? files.map((file) => (sameFile(file, preview) ? item : file)) : [...files, item],
    preview: keep ? preview : item,
  }
}

export const closeItem = (state: PanelState, item: PanelItem): PanelState => {
  if (isPanelTab(item)) {
    const { open, next } = closeTab(state.open, item)

    return { ...state, open, active: item === state.active && next !== null ? next : state.active }
  }

  const at = state.files.findIndex((file) => sameFile(file, item))
  const files = state.files.filter((file) => !sameFile(file, item))
  const rest = { ...state, files, preview: sameFile(item, state.preview) ? null : state.preview }

  if (!sameFile(item, visibleDoc(state))) return rest
  const next = files[Math.min(at, files.length - 1)]

  return openItem(rest, next ?? (item.pull ? "prs" : item.project ? "library" : "files"))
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

  if (files.every((file, i) => file === state.files[i])) return state

  return {
    ...state,
    files,
    preview: state.preview && update(state.preview),
    active: isPanelTab(state.active) ? state.active : update(state.active),
  }
}
