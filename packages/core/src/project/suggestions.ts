import type { Project as ProjectSchema } from "@vibest/schema/project"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Effect, FileSystem, Layer, Option, Path } from "effect"

import { PlatformNode } from "../effect/platform.ts"
import { ProjectStore } from "./store.ts"

export * as ProjectSuggestions from "./suggestions.ts"

const SCAN_CONCURRENCY = 16
const LINK_CONCURRENCY = 4

const comparePaths = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

interface FolderEntry {
  readonly directory: string
  readonly canonical: string
}

interface ScanTarget {
  readonly directory: string
  readonly canonical: string
  readonly direct: boolean
}

interface Candidate {
  readonly directory: string
  readonly canonical: string
  readonly gitType?: FileSystem.File.Type
}

export interface Interface {
  readonly list: () => Effect.Effect<ReadonlyArray<ProjectSchema.Suggestion>>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/ProjectSuggestions") {}

export const make = Effect.gen(function* () {
  const projectStore = yield* ProjectStore.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const rawHome = yield* Config.String("HOME").pipe(Config.withDefault(""), Effect.orDie)

  const userHome =
    rawHome === "" ? "" : yield* fs.realPath(rawHome).pipe(Effect.orElseSucceed(() => path.resolve(rawHome)))

  const inside = (root: string, target: string) => {
    const relative = path.relative(root, target)

    return relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative)
  }

  const devOf = (directory: string) =>
    fs.stat(directory).pipe(
      Effect.map((info) => info.dev),
      Effect.option,
    )

  const mayReadAbove = (above: string) => path.dirname(above) !== above && (userHome === "" || !inside(above, userHome))

  const canReadAbove = (above: string, parents: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const [aboveDev, upDev] = yield* Effect.all([devOf(above), devOf(path.dirname(above))], { concurrency: 2 })

      if (Option.isNone(aboveDev) || Option.isNone(upDev) || aboveDev.value !== upDev.value) return false
      const parentDevs = yield* Effect.forEach(parents, devOf, { concurrency: SCAN_CONCURRENCY })

      return parentDevs.some((dev) => Option.isSome(dev) && dev.value === aboveDev.value)
    })

  const readEntries = (directory: string) =>
    fs.readDirectoryEntries(directory).pipe(Effect.orElseSucceed((): ReadonlyArray<FileSystem.DirectoryEntry> => []))

  const resolveFolder = (
    parent: string,
    canonicalParent: string,
    entry: FileSystem.DirectoryEntry,
  ): Effect.Effect<FolderEntry | undefined> => {
    if (entry.name.startsWith(".")) return Effect.succeed(undefined)
    const child = path.join(parent, entry.name)

    if (entry.type === "Directory")
      return Effect.succeed({ directory: child, canonical: path.join(canonicalParent, entry.name) })

    if (entry.type !== "SymbolicLink" && entry.type !== "Unknown") return Effect.succeed(undefined)

    return Effect.gen(function* () {
      const info = yield* fs.stat(child).pipe(Effect.option)

      if (Option.isNone(info) || info.value.type !== "Directory") return undefined
      const canonical = yield* fs.realPath(child).pipe(Effect.orElseSucceed(() => child))

      return { directory: child, canonical }
    })
  }

  const probeRepository = (directory: string, gitType?: FileSystem.File.Type): Effect.Effect<number | undefined> => {
    if (gitType === "File") return Effect.succeed(undefined)
    const confirmedDirectory = gitType === "Directory"

    return fs.stat(path.join(directory, ".git", "logs", "HEAD")).pipe(
      Effect.map((info) =>
        info.type === "File" ? (Option.getOrUndefined(info.mtime)?.getTime() ?? 0) : confirmedDirectory ? 0 : undefined,
      ),
      Effect.catchReason("PlatformError", "NotFound", () =>
        confirmedDirectory
          ? Effect.succeed(0)
          : fs.stat(path.join(directory, ".git")).pipe(
              Effect.map((info) => (info.type === "Directory" ? 0 : undefined)),
              Effect.orElseSucceed(() => undefined),
            ),
      ),
      Effect.orElseSucceed(() => (confirmedDirectory ? 0 : undefined)),
    )
  }

  const list = Effect.fn("ProjectSuggestions.list")(function* () {
    const projects = yield* projectStore.listProjects()

    if (projects.length === 0) return []

    const known = new Set(projects.map((project) => project.directory))
    const directParents = new Set<string>()
    const candidateAbove = new Map<string, Array<string>>()

    for (const project of projects) {
      const parent = path.dirname(project.directory)
      directParents.add(parent)
      const above = path.dirname(parent)

      if (!mayReadAbove(above)) continue
      const parents = candidateAbove.get(above)

      if (parents === undefined) candidateAbove.set(above, [parent])
      else if (!parents.includes(parent)) parents.push(parent)
    }

    const cachedEntries = new Map<string, ReadonlyArray<FileSystem.DirectoryEntry>>()

    const entriesOf = (directory: string) => {
      const cached = cachedEntries.get(directory)

      if (cached !== undefined) return Effect.succeed(cached)

      return readEntries(directory).pipe(
        Effect.tap((entries) => Effect.sync(() => cachedEntries.set(directory, entries))),
      )
    }

    const expandedFromAbove = yield* Effect.forEach(
      [...candidateAbove],
      ([above, parents]) =>
        Effect.gen(function* () {
          if (!(yield* canReadAbove(above, parents))) return []
          const entries = yield* entriesOf(above)

          const folders = yield* Effect.forEach(entries, (entry) => resolveFolder(above, above, entry), {
            concurrency: LINK_CONCURRENCY,
          })

          return folders.flatMap((folder) =>
            folder === undefined || known.has(folder.directory) || known.has(folder.canonical) ? [] : [folder],
          )
        }),
      { concurrency: SCAN_CONCURRENCY },
    )

    const seenParents = new Set<string>(directParents)

    const foldersToScan: Array<ScanTarget> = [...directParents].map((directory) => ({
      directory,
      canonical: directory,
      direct: true,
    }))

    for (const group of expandedFromAbove)
      for (const folder of group) {
        if (seenParents.has(folder.canonical)) continue
        seenParents.add(folder.canonical)
        foldersToScan.push({ directory: folder.directory, canonical: folder.canonical, direct: false })
      }

    const discovered = yield* Effect.forEach(
      foldersToScan,
      ({ directory, canonical, direct }): Effect.Effect<ReadonlyArray<Candidate>> =>
        Effect.gen(function* () {
          const entries = yield* entriesOf(directory)
          const gitEntry = direct ? undefined : entries.find((entry) => entry.name === ".git")

          if (gitEntry !== undefined) return [{ directory, canonical, gitType: gitEntry.type }]

          const children = yield* Effect.forEach(entries, (entry) => resolveFolder(directory, canonical, entry), {
            concurrency: LINK_CONCURRENCY,
          })

          return children.flatMap((child): ReadonlyArray<Candidate> =>
            child === undefined || known.has(child.directory) || known.has(child.canonical)
              ? []
              : [{ directory: child.directory, canonical: child.canonical }],
          )
        }),
      { concurrency: SCAN_CONCURRENCY },
    )

    const seenCandidates = new Set<string>()
    const candidates: Array<Candidate> = []

    for (const group of discovered)
      for (const candidate of group) {
        if (seenCandidates.has(candidate.canonical)) continue
        seenCandidates.add(candidate.canonical)
        candidates.push(candidate)
      }

    const timed = yield* Effect.forEach(
      candidates,
      (candidate) =>
        probeRepository(candidate.directory, candidate.gitType).pipe(
          Effect.map((usedAt) => (usedAt === undefined ? undefined : { directory: candidate.directory, usedAt })),
        ),
      { concurrency: SCAN_CONCURRENCY },
    )

    return timed
      .flatMap((entry) => (entry === undefined ? [] : [entry]))
      .toSorted((a, b) => b.usedAt - a.usedAt || comparePaths(a.directory, b.directory))
      .map(({ directory }): ProjectSchema.Suggestion => ({ directory }))
  })

  return Service.of({ list })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [ProjectStore.node, PlatformNode.fileSystem, PlatformNode.path],
})
