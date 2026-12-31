import { ProjectFolder } from "@vibest/schema/project-folder"

import type { PanelFile } from "./panel-file.ts"

export const libraryRoots: readonly string[] = [
  ProjectFolder.notes,
  ProjectFolder.preferences,
  ProjectFolder.artifacts,
  ProjectFolder.memory,
]

export interface TreeRoot {
  readonly key: string
  readonly cwd: string | null
  readonly on: string | null
  readonly project?: PanelFile["project"]
}

export const treeRoot = (file: PanelFile | null, repo: () => TreeRoot): TreeRoot =>
  file?.project
    ? {
        key: JSON.stringify(["project", file.project.directory, file.on]),
        cwd: file.project.directory,
        on: file.on,
        project: file.project,
      }
    : repo()

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"])

const extensionOf = (nameOrPath: string): string => {
  const base = (nameOrPath.split("/").pop() ?? nameOrPath).toLowerCase()
  const dot = base.lastIndexOf(".")

  return dot > 0 ? base.slice(dot + 1) : ""
}

export const isImageFile = (path: string): boolean => IMAGE_EXTS.has(extensionOf(path))

export interface BreadcrumbSegment {
  readonly label: string
  readonly relPath: string
  readonly isFile: boolean
}

const trimTrailingSlash = (value: string): string => (value.length > 1 ? value.replace(/\/+$/, "") : value)

export const relativeFilePath = (file: PanelFile, cwd: string | null | undefined): string | null => {
  const directory = file.project?.directory ?? cwd

  if (!directory) return null
  const prefix = directory.endsWith("/") ? directory : directory + "/"

  return file.path.startsWith(prefix) ? file.path.slice(prefix.length) : null
}

export const fileBreadcrumb = (filePath: string, rootCwd: string | null | undefined): readonly BreadcrumbSegment[] => {
  const cleanFile = trimTrailingSlash(filePath)

  if (!cleanFile) return []

  const cleanRoot = rootCwd ? trimTrailingSlash(rootCwd) : ""

  if (cleanRoot && (cleanFile === cleanRoot || cleanFile.startsWith(`${cleanRoot}/`))) {
    const rootLabel = cleanRoot.split("/").filter(Boolean).pop() ?? cleanRoot
    const rel = cleanFile === cleanRoot ? "" : cleanFile.slice(cleanRoot.length + 1)
    const parts = rel ? rel.split("/").filter(Boolean) : []
    const segments: BreadcrumbSegment[] = [{ label: rootLabel, relPath: "", isFile: false }]

    for (let i = 0; i < parts.length; i++) {
      segments.push({
        label: parts[i] ?? "",
        relPath: parts.slice(0, i + 1).join("/"),
        isFile: i === parts.length - 1,
      })
    }

    return segments
  }

  const parts = cleanFile.split("/").filter(Boolean)
  const shown = parts.slice(-3)

  return shown.map((label, i) => ({
    label,
    relPath: "",
    isFile: i === shown.length - 1,
  }))
}

export const breadcrumbMenus = (file: PanelFile, cwd: string | null) => {
  const root = file.project?.directory ?? cwd
  const parts = fileBreadcrumb(file.path, root)
  const paths = file.path.split("/")

  return parts.map(({ label, isFile }, i) => {
    const path = paths.slice(0, paths.length - parts.length + i + 1).join("/")

    return {
      label: i === 0 && file.project ? file.project.label : label,
      path,
      isFile,
      directory: isFile ? path.slice(0, path.lastIndexOf("/")) || "/" : path,
    }
  })
}

export interface FolderMarks {
  readonly [folder: string]: string
}

const MARK_PRIORITY = new Map<string, number>([
  ["U", 4],
  ["D", 3],
  ["M", 2],
  ["A", 1],
])

const markRank = (mark: string | undefined): number => (mark ? (MARK_PRIORITY.get(mark) ?? 0) : 0)

export const dirtyFolderMarks = (
  marks: Readonly<Record<string, string>>,
  rootCwd: string | null | undefined,
): FolderMarks => {
  const out: { [folder: string]: string } = {}

  if (!rootCwd) return out

  const cleanRoot = trimTrailingSlash(rootCwd)
  const prefix = `${cleanRoot}/`

  for (const [fullPath, mark] of Object.entries(marks)) {
    if (!fullPath.startsWith(prefix)) continue

    const parts = fullPath.slice(prefix.length).split("/").filter(Boolean)

    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/")

      if (markRank(mark) > markRank(out[folder])) out[folder] = mark
    }
  }

  return out
}

const MUTED_ENTRIES = new Set(["node_modules", "dist", "build", "target", ".turbo", ".next", ".cache", ".DS_Store"])

export const isMutedTreeEntry = (name: string): boolean => MUTED_ENTRIES.has(name)

interface RankedPath {
  readonly path: string
  readonly tier: number
  readonly secondary: number
  readonly tie: number
}

const subsequenceSpan = (haystack: string, needle: string): number => {
  let first = -1
  let cursor = 0

  for (let i = 0; i < needle.length; i++) {
    const found = haystack.indexOf(needle[i] ?? "", cursor)

    if (found < 0) return -1

    if (first < 0) first = found

    cursor = found + 1
  }

  return cursor - first
}

export const filterRepoFiles = (paths: readonly string[], query: string, limit = 80): string[] => {
  const q = query.trim().toLowerCase()

  if (q === "") return paths.slice(0, limit)

  const ranked: RankedPath[] = []

  for (const path of paths) {
    const lower = path.toLowerCase()
    const slash = lower.lastIndexOf("/")
    const name = slash >= 0 ? lower.slice(slash + 1) : lower

    if (name.startsWith(q)) {
      ranked.push({ path, tier: 0, secondary: name.length, tie: path.length })
      continue
    }

    const nameAt = name.indexOf(q)

    if (nameAt >= 0) {
      ranked.push({ path, tier: 1, secondary: nameAt, tie: name.length })
      continue
    }

    const pathAt = lower.indexOf(q)

    if (pathAt >= 0) {
      ranked.push({ path, tier: 2, secondary: pathAt, tie: path.length })
      continue
    }

    const span = subsequenceSpan(lower, q)

    if (span >= 0) {
      ranked.push({ path, tier: 3, secondary: span, tie: path.length })
    }
  }

  ranked.sort(
    (a, b) =>
      a.tier - b.tier ||
      a.secondary - b.secondary ||
      a.tie - b.tie ||
      a.path.length - b.path.length ||
      a.path.localeCompare(b.path),
  )

  return ranked.slice(0, limit).map((item) => item.path)
}
