import { ancestorDirs, joinPath, normalizePath, rootPrefix } from "./folder-chooser-paths.ts"
import type { VibestState } from "./vibest-model.ts"

export interface DirectoryEntry {
  readonly name: string
  readonly repository: boolean
}

export interface DirectoryPage {
  readonly data: readonly DirectoryEntry[]
  readonly directory: string
  readonly userHome: string
}

export type Older = "here" | "there"

export interface HostOption {
  readonly environmentId: string
  readonly label: string
  readonly isLocal: boolean
  readonly iconMachine: string | null
  readonly offline: string | null
}

export const hereLabel = (isMac: boolean): string => (isMac ? "This Mac" : "This computer")
export const hereWithin = (isMac: boolean): string => (isMac ? "this Mac" : "this computer")

const offlineReason = (status: string): string | null => {
  switch (status) {
    case "connected":
      return null
    case "connecting":
      return "Connecting…"
    case "needs_login":
      return "Needs a login"
    case "needs_upgrade":
      return "Runs another vibest version"
    default:
      return "Cannot be reached"
  }
}

export const chooserHosts = (state: VibestState, isMac: boolean): HostOption[] => {
  const out: HostOption[] = []

  if (state.localEnvironmentId !== null) {
    out.push({
      environmentId: state.localEnvironmentId,
      label: hereLabel(isMac),
      isLocal: true,
      iconMachine: null,
      offline: null,
    })
  }

  for (const env of state.environments) {
    if (env.environmentId === state.localEnvironmentId) continue

    const offline = offlineReason(env.status)

    out.push({
      environmentId: env.environmentId,
      label: env.name,
      isLocal: false,
      iconMachine: env.environmentId,
      offline,
    })
  }

  return out
}

export const isHostConnected = (state: VibestState, environmentId: string): boolean => {
  if (state.localEnvironmentId === environmentId) return true

  const found = state.environments.find((env) => env.environmentId === environmentId)

  return found !== undefined && found.status === "connected"
}

export type InputKind = "pick" | "dir" | "find" | "url"

export type DirState =
  | { readonly kind: "loading"; readonly slow: boolean }
  | { readonly kind: "loaded"; readonly entries: readonly DirectoryEntry[] }
  | { readonly kind: "unreadable" }
  | { readonly kind: "not_found" }
  | { readonly kind: "failed"; readonly message: string }

export type SuggestionsState =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly dirs: readonly string[] }
  | { readonly kind: "unsupported" }

export type RowKind = "likely" | "clone_dest" | "tree" | "match"

export type RowMark = "none" | "repository" | "project"

export type FolderNote =
  | { readonly kind: "empty" }
  | { readonly kind: "reading" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "error"; readonly message: string }

export interface ChooserRow {
  readonly key: string
  readonly path: string
  readonly name: string
  readonly sub: string | null
  readonly kind: RowKind
  readonly depth: number
  readonly expanded: boolean | null
  readonly mark: RowMark
}

export const isLeafAction = (row: ChooserRow): boolean =>
  row.kind === "likely" || row.kind === "clone_dest" || row.mark !== "none"

export type TreeLine =
  | { readonly kind: "row"; readonly row: ChooserRow }
  | { readonly kind: "note"; readonly key: string; readonly depth: number; readonly note: FolderNote }

export type ActionVerb = "Add" | "Open" | "Clone"

export type ActionTarget = { readonly kind: "dir"; readonly path: string } | { readonly kind: "default_clone" }

export interface ChooserAction {
  readonly path: string
  readonly target: ActionTarget | null
  readonly verb: ActionVerb
  readonly name: string
  readonly primary: boolean
  readonly enterActs: boolean
  readonly note: string | null
  readonly refused: boolean
}

export interface ChooserList {
  readonly kind: InputKind
  readonly showsNear: boolean
  readonly near: readonly ChooserRow[]
  readonly tree: readonly TreeLine[]
  readonly matches: readonly ChooserRow[]
  readonly action: ChooserAction | null
}

export const listRows = (listed: ChooserList): ChooserRow[] => {
  if (listed.kind === "find") return [...listed.matches]

  const treeRows: ChooserRow[] = []

  for (const line of listed.tree) {
    if (line.kind === "row") treeRows.push(line.row)
  }

  return listed.kind === "dir" ? treeRows : [...listed.near, ...treeRows]
}

export const findListRow = (listed: ChooserList, key: string): ChooserRow | null => {
  for (const row of listed.near) {
    if (row.key === key) return row
  }

  for (const row of listed.matches) {
    if (row.key === key) return row
  }

  for (const line of listed.tree) {
    if (line.kind === "row" && line.row.key === key) return line.row
  }

  return null
}

export interface FetchPlan {
  readonly suggestions: boolean
  readonly home: boolean
  readonly dirs: readonly string[]
}

export interface HostCache {
  userHome: string | null
  readonly dirs: Map<string, DirState>
  readonly open: Set<string>
  readonly dots: Set<string>
  suggestions: SuggestionsState
  tooOld: Older | null
  initialized: boolean
}

export const emptyCache = (): HostCache => ({
  userHome: null,
  dirs: new Map(),
  open: new Set(),
  dots: new Set(),
  suggestions: { kind: "loading" },
  tooOld: null,
  initialized: false,
})

export const dedupKeepOrder = (items: readonly string[]): string[] => {
  const seen = new Set<string>()
  const out: string[] = []

  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
  }

  return out
}

export const visibleEntries = (cache: HostCache, path: string): readonly DirectoryEntry[] => {
  const norm = normalizePath(path)
  const dir = cache.dirs.get(norm)

  if (dir?.kind !== "loaded") return []

  if (cache.dots.has(norm)) return dir.entries

  return dir.entries.filter((entry) => !entry.name.startsWith("."))
}

export const openAncestors = (cache: HostCache, target: string, home: string | null): string[] => {
  const norm = normalizePath(target)
  const prefix = rootPrefix(norm, home)
  const fetch: string[] = []

  for (const ancestor of ancestorDirs(norm, home)) {
    cache.open.add(`${prefix}${ancestor}`)

    if (!cache.dirs.has(ancestor)) {
      cache.dirs.set(ancestor, { kind: "loading", slow: false })
      fetch.push(ancestor)
    }
  }

  return fetch
}

export const requestDir = (cache: HostCache, dir: string): string[] => {
  if (cache.dirs.has(dir)) return []

  cache.dirs.set(dir, { kind: "loading", slow: false })

  return [dir]
}

export interface ParsedPath {
  readonly prefix: "h:" | "d:"
  readonly start: string
  readonly segments: readonly string[]
  readonly rest: string
}

const EMPTY_SEGMENTS: readonly string[] = []

const splitSegments = (tail: string) => {
  if (tail === "") return { segments: EMPTY_SEGMENTS, rest: "" }

  const at = tail.lastIndexOf("/")

  if (at < 0) return { segments: EMPTY_SEGMENTS, rest: tail }

  return {
    segments: tail.slice(0, at).split("/").filter(Boolean),
    rest: tail.slice(at + 1),
  }
}

export const parseTypedPath = (text: string, home: string, isMac: boolean): ParsedPath => {
  const normHome = normalizePath(home)
  const t = text.trim()

  if (t === "~") return { prefix: "h:", start: normHome, segments: [], rest: "" }

  if (t.startsWith("~/")) return { prefix: "h:", start: normHome, ...splitSegments(t.slice(2)) }

  const matchesHome =
    normHome !== "/" &&
    t.length >= normHome.length &&
    (t.startsWith(normHome) || (isMac && t.slice(0, normHome.length).toLowerCase() === normHome.toLowerCase())) &&
    (t.length === normHome.length || t[normHome.length] === "/")

  if (matchesHome) {
    const after = t.slice(normHome.length).replace(/^\/+/, "")

    return { prefix: "h:", start: normHome, ...splitSegments(after) }
  }

  return { prefix: "d:", start: "/", ...splitSegments(t.replace(/^\/+/, "")) }
}

export const findEntry = (entries: readonly DirectoryEntry[], seg: string): DirectoryEntry | undefined =>
  entries.find((entry) => entry.name === seg) ?? entries.find((entry) => entry.name.toLowerCase() === seg.toLowerCase())

export const resolveCanonicalDir = (
  cache: HostCache,
  start: string,
  segments: readonly string[],
  projects: ReadonlySet<string>,
): string | null => {
  let at = start

  for (const seg of segments) {
    const state = cache.dirs.get(at)

    if (state?.kind !== "loaded") return null

    const entry = findEntry(state.entries, seg)

    if (!entry) return null

    at = joinPath(at, entry.name)

    if (entry.repository || projects.has(at)) return null
  }

  return at
}

export const walkTree = (
  cache: HostCache,
  prefix: "h:" | "d:",
  path: string,
  depth: number,
  projects: ReadonlySet<string>,
  out: TreeLine[],
): void => {
  const norm = normalizePath(path)
  const dir = cache.dirs.get(norm)

  if (!dir || (dir.kind === "loading" && !dir.slow)) return

  if (dir.kind === "loading") {
    out.push({ kind: "note", key: `n:${prefix}${norm}`, depth, note: { kind: "reading" } })

    return
  }

  if (dir.kind === "unreadable") {
    out.push({ kind: "note", key: `n:${prefix}${norm}`, depth, note: { kind: "unreadable" } })

    return
  }

  if (dir.kind === "not_found") {
    out.push({
      kind: "note",
      key: `n:${prefix}${norm}`,
      depth,
      note: { kind: "error", message: "Folder not found." },
    })

    return
  }

  if (dir.kind === "failed") {
    out.push({
      kind: "note",
      key: `n:${prefix}${norm}`,
      depth,
      note: { kind: "error", message: dir.message },
    })

    return
  }

  const entries = visibleEntries(cache, norm)

  if (entries.length === 0) {
    out.push({ kind: "note", key: `n:${prefix}${norm}`, depth, note: { kind: "empty" } })

    return
  }

  for (const entry of entries) {
    const full = joinPath(norm, entry.name)
    const isProj = projects.has(full)
    const mark: RowMark = isProj ? "project" : entry.repository ? "repository" : "none"
    const leaf = mark !== "none"
    const key = `${prefix}${full}`
    const open = !leaf && cache.open.has(key)

    out.push({
      kind: "row",
      row: {
        key,
        path: full,
        name: entry.name,
        sub: null,
        kind: "tree",
        depth,
        expanded: leaf ? null : open,
        mark,
      },
    })

    if (open) walkTree(cache, prefix, full, depth + 1, projects, out)
  }
}
