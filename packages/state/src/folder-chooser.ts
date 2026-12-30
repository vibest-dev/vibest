import {
  baseName,
  displayPath,
  fieldPrefix,
  isForbiddenRoot,
  isGitUrl,
  joinPath,
  normalizePath,
  parentDir,
  repoNameFromUrl,
  rowPath,
  rowRoot,
  treeKey,
} from "./folder-chooser-paths.ts"
import {
  type ChooserAction,
  type ChooserList,
  type ChooserRow,
  dedupKeepOrder,
  type DirectoryPage,
  type DirState,
  emptyCache,
  type FetchPlan,
  findEntry,
  findListRow,
  hereWithin,
  type HostCache,
  type HostOption,
  type InputKind,
  openAncestors,
  type Older,
  parseTypedPath,
  requestDir,
  resolveCanonicalDir,
  type RowMark,
  type SuggestionsState,
  type TreeLine,
  visibleEntries,
  walkTree,
} from "./folder-chooser-types.ts"

export {
  ancestorDirs,
  baseName,
  cloneErrorLine,
  displayPath,
  fieldPrefix,
  isForbiddenRoot,
  isGitUrl,
  joinPath,
  normalizePath,
  parentDir,
  projectParents,
  repoNameFromUrl,
  rootPrefix,
  rowPath,
  rowRoot,
  treeKey,
} from "./folder-chooser-paths.ts"

export {
  type ActionTarget,
  type ActionVerb,
  type ChooserAction,
  chooserHosts,
  type ChooserList,
  type ChooserRow,
  type DirectoryEntry,
  type DirectoryPage,
  type DirState,
  type FetchPlan,
  findListRow,
  type FolderNote,
  type HostCache,
  type HostOption,
  type InputKind,
  isHostConnected,
  isLeafAction,
  listRows,
  type Older,
  type RowKind,
  type RowMark,
  type SuggestionsState,
  type TreeLine,
} from "./folder-chooser-types.ts"

const SINGLE_CHILD_LIMIT = 20
const MAX_LIKELY = 4
const MAX_DESTS = 3

export interface RevealedFolder {
  readonly key: string
  readonly fetch: string[]
}

export interface TabCompleted {
  readonly next: string
  readonly fetch: string[]
}

const repoCountNote = (repoCount: number): string | null => {
  if (repoCount === 0) return null

  if (repoCount === 1) return "The Git repository in it becomes one project."

  return `The ${repoCount} Git repositories in it become one project.`
}

export class ChooserState {
  hostId = ""
  hostLabel = ""
  isLocal = false
  forceUrl = false
  mark: string | null = null
  say: string | null = null
  private followSingle: { readonly key: string; readonly remaining: number } | null = null
  readonly caches = new Map<string, HostCache>()

  constructor(readonly isMac = false) {}

  private cacheOf(hostId: string): HostCache {
    let entry = this.caches.get(hostId)

    if (!entry) {
      entry = emptyCache()
      this.caches.set(hostId, entry)
    }

    return entry
  }

  kind(text: string): InputKind {
    const t = text.trim()

    if (this.forceUrl || isGitUrl(text)) return "url"

    if (t === "~" || t.startsWith("~/") || t.startsWith("/")) return "dir"

    if (t !== "") return "find"

    return "pick"
  }

  cache(): HostCache | null {
    return this.caches.get(this.hostId) ?? null
  }

  home(): string | null {
    return this.cache()?.userHome ?? null
  }

  there(): string {
    return this.isLocal ? hereWithin(this.isMac) : this.hostLabel
  }

  isLocalMac(): boolean {
    return this.isLocal && this.isMac
  }

  browseUnsupported(): Older | null {
    return this.cache()?.tooOld ?? null
  }

  browseUnsupportedNote(): string | null {
    const tooOld = this.browseUnsupported()

    if (tooOld === null) return null

    const machine = tooOld === "here" ? hereWithin(this.isMac) : this.there()

    return `Update Vibest on ${machine} to browse its folders.`
  }

  onBrowseUnsupported(hostId: string, older: Older, localHome: string | null): void {
    const entry = this.cacheOf(hostId)
    entry.tooOld = older
    entry.suggestions = { kind: "unsupported" }
    entry.initialized = true

    if (entry.userHome === null && localHome && localHome !== "") entry.userHome = normalizePath(localHome)
  }

  private pathAction(path: string, mark: RowMark): ChooserAction | null {
    const name = baseName(path)

    if (isForbiddenRoot(path, this.home())) {
      return {
        path,
        target: null,
        verb: "Add",
        name,
        primary: true,
        enterActs: false,
        note: "It cannot be a project: it holds all your other folders.",
        refused: true,
      }
    }

    if (mark === "project") {
      return {
        path,
        target: { kind: "dir", path },
        verb: "Open",
        name,
        primary: true,
        enterActs: true,
        note: "Already a project.",
        refused: false,
      }
    }

    if (mark === "repository") {
      return {
        path,
        target: { kind: "dir", path },
        verb: "Add",
        name,
        primary: true,
        enterActs: true,
        note: null,
        refused: false,
      }
    }

    return null
  }

  private directAction(text: string, kind: InputKind, projects: ReadonlySet<string>): ChooserAction | null {
    const t = text.trim()

    if (kind === "url") {
      const name = repoNameFromUrl(t)

      if (name === null) return null

      return {
        path: "",
        target: { kind: "default_clone" },
        verb: "Clone",
        name,
        primary: true,
        enterActs: true,
        note: null,
        refused: false,
      }
    }

    if (kind !== "dir") return null

    const home = this.home()

    const resolved =
      t === "~"
        ? home === null
          ? null
          : normalizePath(home)
        : t.startsWith("~/")
          ? home === null
            ? null
            : t.length === 2
              ? normalizePath(home)
              : normalizePath(joinPath(home, t.slice(2)))
          : normalizePath(t)

    if (resolved === null) {
      return {
        path: t,
        target: null,
        verb: "Add",
        name: baseName(t),
        primary: true,
        enterActs: false,
        note: `Enter the full path on ${this.there()}, starting with /.`,
        refused: true,
      }
    }

    return this.pathAction(resolved, projects.has(resolved) ? "project" : "repository")
  }

  beginHost(host: HostOption, lastProjectDir: string | null): FetchPlan {
    this.hostId = host.environmentId
    this.hostLabel = host.label
    this.isLocal = host.isLocal
    this.say = null
    this.mark = null
    this.followSingle = null

    const entry = this.cacheOf(host.environmentId)

    if (entry.tooOld !== null) return { suggestions: false, home: false, dirs: [] }

    const suggestions = entry.suggestions.kind === "loading" && !entry.initialized

    if (entry.userHome === null) return { suggestions, home: true, dirs: [] }

    let dirs: string[] = []

    if (!entry.initialized) {
      entry.initialized = true
      const opensAt = lastProjectDir ? parentDir(lastProjectDir) : (entry.userHome ?? "/")
      dirs = openAncestors(entry, opensAt, entry.userHome)
    }

    return { suggestions, home: false, dirs }
  }

  onHomeLoaded(
    hostId: string,
    page: DirectoryPage,
    lastProjectDir: string | null,
    projects: ReadonlySet<string>,
    text: string,
  ): string[] {
    const homeNorm = normalizePath(page.userHome)
    const dirNorm = normalizePath(page.directory)
    const entry = this.cacheOf(hostId)
    entry.tooOld = null
    entry.userHome = homeNorm
    entry.dirs.set(dirNorm, { kind: "loaded", entries: page.data })

    const fetch: string[] = []

    if (!entry.initialized) {
      entry.initialized = true
      const opensAt = lastProjectDir ? parentDir(lastProjectDir) : homeNorm
      fetch.push(...openAncestors(entry, opensAt, homeNorm))
    }

    if (hostId === this.hostId && this.kind(text) === "dir") {
      fetch.push(...this.resolveTypedPath(text, projects))
    }

    return dedupKeepOrder(fetch)
  }

  onDirLoaded(hostId: string, dir: string, state: DirState, projects: ReadonlySet<string>, text: string): string[] {
    const dirNorm = normalizePath(dir)
    const entry = this.cacheOf(hostId)
    entry.dirs.set(dirNorm, state)

    if (hostId !== this.hostId) return []

    const fetch: string[] = []

    if (this.followSingle && rowPath(this.followSingle.key) === dirNorm) {
      const { key, remaining } = this.followSingle
      this.followSingle = null
      fetch.push(...this.continueSingleChild(key, remaining, projects))
    }

    if (this.kind(text) === "dir") fetch.push(...this.resolveTypedPath(text, projects))

    return dedupKeepOrder(fetch)
  }

  markLoadingSlow(hostId: string, dir: string): boolean {
    const dirNorm = normalizePath(dir)
    const entry = this.caches.get(hostId)
    const state = entry?.dirs.get(dirNorm)

    if (state?.kind === "loading" && !state.slow) {
      entry!.dirs.set(dirNorm, { kind: "loading", slow: true })

      return true
    }

    return false
  }

  onSuggestions(hostId: string, state: SuggestionsState): void {
    this.cacheOf(hostId).suggestions = state
  }

  toggleTreeRow(key: string, projects: ReadonlySet<string>): string[] {
    const cache = this.caches.get(this.hostId)

    if (!cache) return []

    if (cache.open.delete(key)) {
      if (this.followSingle && (this.followSingle.key === key || this.followSingle.key.startsWith(`${key}/`))) {
        this.followSingle = null
      }

      return []
    }

    return this.openTreeRow(key, projects)
  }

  openTreeRow(key: string, projects: ReadonlySet<string>): string[] {
    const cache = this.caches.get(this.hostId)

    if (!cache) return []

    cache.open.add(key)
    this.followSingle = null

    return this.continueSingleChild(key, SINGLE_CHILD_LIMIT, projects)
  }

  closeTreeRow(key: string): void {
    this.caches.get(this.hostId)?.open.delete(key)

    if (this.followSingle && (this.followSingle.key === key || this.followSingle.key.startsWith(`${key}/`))) {
      this.followSingle = null
    }
  }

  private continueSingleChild(startKey: string, startRemaining: number, projects: ReadonlySet<string>): string[] {
    const prefix = rowRoot(startKey)
    let key = startKey
    let remaining = startRemaining

    for (;;) {
      const path = normalizePath(rowPath(key))
      const cache = this.caches.get(this.hostId)

      if (!cache || !cache.open.has(key)) return []

      const state = cache.dirs.get(path)

      if (!state) {
        cache.dirs.set(path, { kind: "loading", slow: false })

        if (remaining > 0) this.followSingle = { key, remaining }

        return [path]
      }

      if (state.kind === "loading") {
        if (remaining > 0) this.followSingle = { key, remaining }

        return []
      }

      if (state.kind !== "loaded" || remaining === 0) return []

      const visible = visibleEntries(cache, path)

      if (visible.length !== 1) return []

      const only = visible[0]!
      const childPath = joinPath(path, only.name)

      if (only.repository || projects.has(childPath)) return []

      const childKey = `${prefix}${childPath}`

      if (cache.open.has(childKey)) return []

      cache.open.add(childKey)
      remaining -= 1
      key = childKey
    }
  }

  onTextChanged(text: string, projects: ReadonlySet<string>, parents: readonly string[]): string[] {
    this.say = null
    this.mark = null
    this.followSingle = null
    const kind = this.kind(text)

    if (kind === "pick") return []

    if (kind === "find") {
      this.mark = this.findRows(text, projects)[0]?.key ?? null

      return []
    }

    if (kind === "url") {
      this.mark = this.nearRows(text, projects, parents)[0]?.key ?? null

      return []
    }

    if (this.browseUnsupported() !== null) return []

    return this.resolveTypedPath(text, projects)
  }

  resolveTypedPath(text: string, projects: ReadonlySet<string>): string[] {
    const home = this.home()

    if (home === null) return []

    this.say = null
    const parsed = parseTypedPath(text, home, this.isLocalMac())
    const { prefix } = parsed
    let at = parsed.start

    for (let idx = 0; idx < parsed.segments.length; idx++) {
      const seg = parsed.segments[idx]!
      const cache = this.caches.get(this.hostId)

      if (!cache) return []

      cache.open.add(`${prefix}${at}`)
      const state = cache.dirs.get(at)

      if (!state) return requestDir(cache, at)

      if (state.kind === "loading") return []

      if (state.kind === "not_found") {
        this.mark = null
        this.say = `There is no folder ${displayPath(at, home)} on ${this.there()}.`

        return []
      }

      if (state.kind === "unreadable" || state.kind === "failed") {
        this.mark = `${prefix}${at}`

        return []
      }

      const entry = findEntry(state.entries, seg)

      if (!entry) {
        const miss = joinPath(at, seg)
        this.mark = null
        this.say = `There is no folder ${displayPath(miss, home)} on ${this.there()}.`

        return []
      }

      if (entry.name.startsWith(".")) cache.dots.add(at)

      at = joinPath(at, entry.name)

      if (entry.repository || projects.has(at)) {
        this.mark = `${prefix}${at}`

        if (idx + 1 < parsed.segments.length || parsed.rest !== "") {
          let typedFull = at

          for (const more of parsed.segments.slice(idx + 1)) typedFull = joinPath(typedFull, more)

          if (parsed.rest !== "") typedFull = joinPath(typedFull, parsed.rest)

          this.say = `${displayPath(typedFull, home)} is part of ${baseName(at)}.`
        }

        return []
      }
    }

    const cache = this.caches.get(this.hostId)

    if (!cache) return []

    cache.open.add(`${prefix}${at}`)

    if (parsed.rest === "") {
      this.mark = `${prefix}${at}`

      return requestDir(cache, at)
    }

    if (parsed.rest.startsWith(".")) cache.dots.add(at)

    const state = cache.dirs.get(at)

    if (!state) return requestDir(cache, at)

    if (state.kind === "loading") return []

    if (state.kind === "not_found") {
      this.mark = null
      this.say = `There is no folder ${displayPath(at, home)} on ${this.there()}.`

      return []
    }

    if (state.kind === "unreadable" || state.kind === "failed") {
      this.mark = `${prefix}${at}`

      return []
    }

    const visible = visibleEntries(cache, at)
    const restLower = parsed.rest.toLowerCase()

    const matched =
      visible.find((e) => e.name === parsed.rest) ??
      visible.find((e) => e.name.toLowerCase() === restLower) ??
      visible.find((e) => e.name.toLowerCase().startsWith(restLower))

    if (matched) {
      this.mark = `${prefix}${joinPath(at, matched.name)}`
    } else {
      this.mark = null
      this.say = `Nothing in ${displayPath(at, home)} begins with ${parsed.rest}.`
    }

    return []
  }

  tabComplete(text: string, projects: ReadonlySet<string>, parents: readonly string[]): TabCompleted | null {
    if (this.kind(text) !== "dir") return null

    const home = this.home()

    if (home === null) return null

    const parsed = parseTypedPath(text, home, this.isLocalMac())

    if (parsed.rest === "") return null

    const cache = this.caches.get(this.hostId)

    if (!cache) return null

    const dirNorm = resolveCanonicalDir(cache, parsed.start, parsed.segments, projects)

    if (dirNorm === null) return null

    const state = cache.dirs.get(dirNorm)

    if (state?.kind !== "loaded") return null

    const restLower = parsed.rest.toLowerCase()
    const wantDot = parsed.rest.startsWith(".")

    const matches = state.entries.filter(
      (e) => e.name.startsWith(".") === wantDot && e.name.toLowerCase().startsWith(restLower),
    )

    if (matches.length === 0) return null

    let common = matches[0]!.name

    for (const entry of matches.slice(1)) {
      while (!entry.name.toLowerCase().startsWith(common.toLowerCase())) common = common.slice(0, -1)
    }

    const slash = matches.length === 1 && !matches[0]!.repository && !projects.has(joinPath(dirNorm, common)) ? "/" : ""
    const next = `${fieldPrefix(dirNorm, home)}${common}${slash}`
    const fetch = this.onTextChanged(next, projects, parents)

    return { next, fetch }
  }

  revealFolder(path: string): RevealedFolder {
    const home = this.home()
    const norm = normalizePath(path)
    const key = treeKey(norm, home)
    const cache = this.caches.get(this.hostId)
    const fetch = cache ? openAncestors(cache, norm, home) : []

    this.mark = key
    this.say = null

    return { key, fetch }
  }

  showsNear(text: string, projects: ReadonlySet<string>): boolean {
    const kind = this.kind(text)

    if (kind === "pick") {
      const suggestions = this.cache()?.suggestions

      return (
        projects.size > 0 &&
        suggestions?.kind === "loaded" &&
        suggestions.dirs.some((d) => !projects.has(normalizePath(d)))
      )
    }

    return kind === "url"
  }

  nearRows(text: string, projects: ReadonlySet<string>, parents: readonly string[]): ChooserRow[] {
    const home = this.home()
    const kind = this.kind(text)

    if (kind === "pick") {
      const suggestions = this.cache()?.suggestions

      if (suggestions?.kind !== "loaded") return []

      const out: ChooserRow[] = []

      for (const raw of suggestions.dirs) {
        const dir = normalizePath(raw)

        if (projects.has(dir)) continue

        out.push({
          key: `t:${dir}`,
          path: dir,
          name: baseName(dir),
          sub: displayPath(parentDir(dir), home),
          kind: "likely",
          depth: 0,
          expanded: null,
          mark: "repository",
        })

        if (out.length >= MAX_LIKELY) break
      }

      return out
    }

    if (kind === "url") {
      const name = repoNameFromUrl(text)

      if (name === null) return []

      const list: string[] = []

      for (const parent of parents) {
        if (list.length >= MAX_DESTS) break
        list.push(parent)
      }

      if (list.length === 0 && home !== null) list.push(joinPath(home, "code"))

      return list.map((parent): ChooserRow => {
        const dest = joinPath(parent, name)

        return {
          key: `c:${dest}`,
          path: dest,
          name: displayPath(dest, home),
          sub: null,
          kind: "clone_dest",
          depth: 0,
          expanded: null,
          mark: "none",
        }
      })
    }

    return []
  }

  treeLines(projects: ReadonlySet<string>): TreeLine[] {
    const cache = this.cache()

    if (!cache || cache.tooOld !== null) return []

    const out: TreeLine[] = []

    const roots: readonly (readonly ["h:" | "d:", string, string, string])[] = [
      ["d:", "/", "/", "Whole disk"],
      ...(cache.userHome !== null ? ([["h:", normalizePath(cache.userHome), "~", "Home folder"]] as const) : []),
    ]

    for (const [prefix, path, name, sub] of roots) {
      const key = `${prefix}${path}`
      const open = cache.open.has(key)

      out.push({
        kind: "row",
        row: { key, path, name, sub, kind: "tree", depth: 0, expanded: open, mark: "none" },
      })

      if (open) walkTree(cache, prefix, path, 1, projects, out)
    }

    return out
  }

  findRows(text: string, projects: ReadonlySet<string>): ChooserRow[] {
    if (this.browseUnsupported() !== null) return []

    const query = text.trim().toLowerCase()

    if (query === "") return []

    const home = this.home()
    const seen = new Set<string>()
    const hits: ChooserRow[] = []

    const suggestions = this.cache()?.suggestions

    if (suggestions?.kind === "loaded") {
      for (const raw of suggestions.dirs) {
        const dir = normalizePath(raw)

        if (projects.has(dir) || seen.has(dir)) continue

        seen.add(dir)
        const name = baseName(dir)

        if (name.toLowerCase().includes(query)) {
          hits.push({
            key: `t:${dir}`,
            path: dir,
            name,
            sub: displayPath(parentDir(dir), home),
            kind: "match",
            depth: 0,
            expanded: null,
            mark: "repository",
          })
        }
      }
    }

    for (const line of this.treeLines(projects)) {
      if (line.kind !== "row") continue

      const { row } = line

      if (row.depth === 0 || seen.has(row.path)) continue

      seen.add(row.path)

      if (row.name.toLowerCase().includes(query)) {
        hits.push({
          key: `f:${row.path}`,
          path: row.path,
          name: row.name,
          sub: displayPath(parentDir(row.path), home),
          kind: "match",
          depth: 0,
          expanded: null,
          mark: row.mark,
        })
      }
    }

    hits.sort((a, b) => {
      const aPrefix = Number(a.name.toLowerCase().startsWith(query))
      const bPrefix = Number(b.name.toLowerCase().startsWith(query))

      if (bPrefix !== aPrefix) return bPrefix - aPrefix

      const aLeaf = Number(a.mark !== "none")
      const bLeaf = Number(b.mark !== "none")

      if (bLeaf !== aLeaf) return bLeaf - aLeaf

      return a.name.localeCompare(b.name)
    })

    return hits
  }

  private dirContainsChild(parent: string, childName: string): boolean {
    const state = this.cache()?.dirs.get(normalizePath(parent))

    if (state?.kind !== "loaded") return false

    const lower = childName.toLowerCase()

    return state.entries.some((e) => e.name.toLowerCase() === lower)
  }

  actionForRow(text: string, kind: InputKind, row: ChooserRow): ChooserAction | null {
    const name = baseName(row.path)

    if (kind === "url") {
      const repoName = repoNameFromUrl(text)

      if (repoName === null) return null

      const dest = row.kind === "clone_dest" ? row.path : joinPath(row.path, repoName)

      if (row.mark !== "none") {
        return {
          path: row.path,
          target: null,
          verb: "Clone",
          name: repoName,
          primary: true,
          enterActs: false,
          note: `${name} is a repository. Choose a folder beside it.`,
          refused: true,
        }
      }

      if (this.dirContainsChild(parentDir(dest), repoName)) {
        return {
          path: dest,
          target: null,
          verb: "Clone",
          name: repoName,
          primary: true,
          enterActs: false,
          note: "There is a folder with this name already.",
          refused: true,
        }
      }

      return {
        path: dest,
        target: { kind: "dir", path: dest },
        verb: "Clone",
        name: repoName,
        primary: true,
        enterActs: row.kind === "clone_dest",
        note: null,
        refused: false,
      }
    }

    const direct = this.pathAction(row.path, row.mark)

    if (direct !== null) return direct

    const dirState = this.cache()?.dirs.get(normalizePath(row.path))

    if (dirState && (dirState.kind === "unreadable" || dirState.kind === "not_found" || dirState.kind === "failed")) {
      return {
        path: row.path,
        target: null,
        verb: "Add",
        name,
        primary: false,
        enterActs: false,
        note: null,
        refused: false,
      }
    }

    const cache = this.cache()
    const repoCount = cache ? visibleEntries(cache, row.path).filter((e) => e.repository).length : 0

    return {
      path: row.path,
      target: { kind: "dir", path: row.path },
      verb: "Add",
      name,
      primary: false,
      enterActs: false,
      note: repoCountNote(repoCount),
      refused: false,
    }
  }

  list(text: string, projects: ReadonlySet<string>, parents: readonly string[]): ChooserList {
    const kind = this.kind(text)
    const showsNear = this.showsNear(text, projects)
    const near = showsNear ? this.nearRows(text, projects, parents) : []
    const tree = kind === "find" ? [] : this.treeLines(projects)
    const matches = kind === "find" ? this.findRows(text, projects) : []
    const listed: ChooserList = { kind, showsNear, near, tree, matches, action: null }

    const markedRow = this.mark !== null ? findListRow(listed, this.mark) : null

    const action =
      (markedRow !== null ? this.actionForRow(text, kind, markedRow) : null) ??
      (this.browseUnsupported() !== null ? this.directAction(text, kind, projects) : null)

    return { ...listed, action }
  }
}
