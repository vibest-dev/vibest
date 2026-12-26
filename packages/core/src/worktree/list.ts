import { ALLOCATION_LEAF } from "@vibest/schema/layout"
import { ProjectNotFound } from "@vibest/schema/project"
import { type WorktreeProject, type WorktreeRepository, type WorktreeSession } from "@vibest/schema/worktree"
import { Effect, FileSystem, Path } from "effect"

import { listProjectRepositories } from "../project/create.ts"
import { ProjectStore } from "../project/store.ts"
import { SessionStore } from "../session/store.ts"
import { Git } from "./git.ts"
import { WorktreeLocation } from "./location.ts"

const real = (file: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.realPath(file).pipe(Effect.orElseSucceed(() => file)))

const namesIn = (dir: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs.readDirectory(dir).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])),
  )

const repositoryAt = Effect.fn("Worktree.repository")(function* (folder: string) {
  const git = yield* Git.Service
  const known = yield* git.state(folder).pipe(Effect.orElseSucceed(() => undefined))

  if (known === undefined) return { folder, status: "unknown" as const } satisfies WorktreeRepository

  const changed = yield* git.uncommitted(folder).pipe(
    Effect.map((lines) => lines.length),
    Effect.orElseSucceed(() => undefined),
  )

  const commit =
    known.branch === "" ? yield* git.head(folder).pipe(Effect.catchTag("GitError", () => Effect.succeed(""))) : ""

  const head = known.branch !== "" ? { branch: known.branch } : commit !== "" ? { commit } : undefined

  const status =
    changed === undefined
      ? "unknown"
      : changed > 0
        ? "dirty"
        : known.why === "commits not on any branch"
          ? "unsaved"
          : known.saved
            ? "clean"
            : "unknown"

  return {
    folder,
    ...(head !== undefined && head),
    status,
    ...(changed !== undefined && changed > 0 && { changed }),
  } satisfies WorktreeRepository
})

const checkoutOf = (dir: string) =>
  Git.Service.use((git) => git.mainCheckout(dir)).pipe(
    Effect.flatMap((main) => real(main)),
    Effect.orElseSucceed(() => undefined),
  )

const placesOf = Effect.fn("Worktree.places")(function* (dir: string) {
  const children = yield* listProjectRepositories(dir).pipe(Effect.orElseSucceed(() => undefined))

  if (children) {
    const places: Array<{ readonly folder: string; readonly main: string }> = []

    for (const child of children) {
      const main = yield* checkoutOf(child.path)

      if (main === undefined) return undefined
      places.push({ folder: yield* real(child.path), main })
    }

    return places
  }

  const main = yield* checkoutOf(dir)

  if (main === undefined) return undefined

  return [{ folder: yield* real(dir), main }]
})

const allBuckets = Effect.fn("Worktree.buckets")(function* (parents: ReadonlySet<string>) {
  const found: Array<readonly [string, string]> = []

  for (const root of parents) for (const bucket of (yield* namesIn(root)).slice().sort()) found.push([root, bucket])

  return found
})

const byPath = <A extends { readonly path: string }>(rows: Array<A>) =>
  rows.sort((a, b) => a.path.localeCompare(b.path))

export const list = Effect.fn("Worktree.list")(function* (project: string | undefined) {
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const location = yield* WorktreeLocation.Service

  const recorded = (yield* projectStore.listProjects({ includeArchived: true })).map((row) => ({
    id: row.id,
    directory: row.directory,
  }))

  const chosen = yield* Effect.gen(function* () {
    if (project === undefined) return recorded

    const found = recorded.filter((row) => row.id === project)

    if (found.length === 0) return yield* new ProjectNotFound({ projectId: project })

    return found
  })

  const parents = new Set<string>()

  for (const row of chosen) for (const root of yield* location.roots(row.directory ?? undefined)) parents.add(root)

  const candidates: Array<string> = []

  for (const [root, bucket] of yield* allBuckets(parents)) {
    const parent = path.join(root, bucket)

    for (const leaf of (yield* namesIn(parent)).slice().sort()) {
      if (!ALLOCATION_LEAF.test(leaf)) continue
      const dir = path.join(parent, leaf)
      const info = yield* fs.stat(dir).pipe(Effect.orElseSucceed(() => undefined))

      if (info !== undefined && info.type === "Directory") candidates.push(dir)
    }
  }

  if (candidates.length === 0) {
    return project === undefined
      ? []
      : chosen.map((row): WorktreeProject => ({ projectId: row.id, directory: row.directory, worktrees: [] }))
  }

  const realPaths = new Map<string, string>()

  const realCached = (file: string) =>
    Effect.suspend(() => {
      const hit = realPaths.get(file)

      if (hit !== undefined) return Effect.succeed(hit)

      return fs.realPath(file).pipe(
        Effect.orElseSucceed(() => file),
        Effect.tap((resolved) => Effect.sync(() => realPaths.set(file, resolved))),
      )
    })

  const owners = new Map<string, string>()

  for (const row of chosen) {
    for (const repository of yield* projectStore.projectRemote(row.id))
      owners.set(yield* realCached(repository.path), row.id)
  }

  const resolvedCandidates: Array<{
    readonly at: string
    readonly projectId: string
    readonly places: ReadonlyArray<{ readonly folder: string; readonly main: string }>
  }> = []

  const matchedPaths = new Set<string>()

  for (const dir of candidates) {
    const at = yield* realCached(dir)
    const places = yield* placesOf(at)

    if (places === undefined || places.length === 0) continue
    let projectId: string | undefined

    for (const place of places) {
      const id = owners.get(place.main)

      if (id === undefined || (projectId !== undefined && projectId !== id)) {
        projectId = undefined
        break
      }

      projectId = id
    }

    if (projectId === undefined) continue
    matchedPaths.add(at)
    resolvedCandidates.push({ at, projectId, places })
  }

  const sessionsAt = new Map<string, Array<WorktreeSession & { readonly projectId: string }>>()

  if (matchedPaths.size > 0) {
    for (const row of yield* sessionStore.worktreeSessions()) {
      const at = yield* realCached(row.directory)

      if (!matchedPaths.has(at)) continue

      const session = {
        sessionId: row.id,
        title: row.title,
        status: row.endedAt === null ? ("live" as const) : ("archived" as const),
        projectId: row.projectId,
      }

      const listed = sessionsAt.get(at)

      if (listed === undefined) sessionsAt.set(at, [session])
      else listed.push(session)
    }
  }

  const grouped = new Map<
    string,
    Array<{ path: string; repositories: WorktreeRepository[]; sessions: WorktreeSession[] }>
  >()

  for (const { at, projectId, places } of resolvedCandidates) {
    const repositories: WorktreeRepository[] = []

    for (const place of places) repositories.push(yield* repositoryAt(place.folder))
    const sessions: WorktreeSession[] = []

    for (const session of sessionsAt.get(at) ?? []) {
      if (session.projectId !== projectId) continue
      sessions.push({ sessionId: session.sessionId, title: session.title, status: session.status })
    }

    const worktree = {
      path: at,
      repositories,
      sessions: sessions.sort((a, b) => a.sessionId.localeCompare(b.sessionId)),
    }

    const listed = grouped.get(projectId)

    if (listed === undefined) grouped.set(projectId, [worktree])
    else listed.push(worktree)
  }

  const projects: WorktreeProject[] = []

  for (const row of chosen) {
    const worktrees = byPath(grouped.get(row.id) ?? [])

    if (worktrees.length === 0 && project === undefined) continue
    projects.push({ projectId: row.id, directory: row.directory, worktrees })
  }

  return projects
})
