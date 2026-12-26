import { ALLOCATION_LEAF } from "@vibest/schema/layout"
import { ProjectNotFound } from "@vibest/schema/project"
import { type WorktreeProject, type WorktreeRepository, type WorktreeSession } from "@vibest/schema/worktree"
import { Effect, FileSystem, Path } from "effect"

import { listProjectRepositories } from "../project/create.ts"
import { ProjectStore } from "../project/store.ts"
import { SessionStore } from "../session/store.ts"
import { Git } from "./git.ts"
import { WorktreeLocation } from "./location.ts"

const WORKTREE_CONCURRENCY = 2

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

type RealPath = (file: string) => Effect.Effect<string>

const checkoutOf = (dir: string, real: RealPath) =>
  Git.Service.use((git) => git.mainCheckout(dir)).pipe(
    Effect.flatMap(real),
    Effect.orElseSucceed(() => undefined),
  )

const placesOf = Effect.fn("Worktree.places")(function* (dir: string, real: RealPath) {
  const children = yield* listProjectRepositories(dir).pipe(Effect.orElseSucceed(() => undefined))

  if (children) {
    const places = yield* Effect.forEach(
      children,
      (child) =>
        Effect.gen(function* () {
          const main = yield* checkoutOf(child.path, real)

          return main === undefined ? undefined : { folder: yield* real(child.path), main }
        }),
      { concurrency: WORKTREE_CONCURRENCY },
    )

    return places.every((place) => place !== undefined) ? places : undefined
  }

  const main = yield* checkoutOf(dir, real)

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

  const emptyProjects = () =>
    project === undefined
      ? []
      : chosen.map((row): WorktreeProject => ({ projectId: row.id, directory: row.directory, worktrees: [] }))

  if (candidates.length === 0) return emptyProjects()

  const realPaths = new Map<string, string>()

  const real: RealPath = (file) =>
    Effect.suspend(() => {
      const hit = realPaths.get(file)

      return hit !== undefined
        ? Effect.succeed(hit)
        : fs.realPath(file).pipe(
            Effect.orElseSucceed(() => file),
            Effect.tap((resolved) => Effect.sync(() => void realPaths.set(file, resolved))),
          )
    })

  const owners = new Map<string, string>()

  for (const row of chosen) {
    for (const repository of yield* projectStore.projectRemote(row.id)) owners.set(yield* real(repository.path), row.id)
  }

  const matched = (yield* Effect.forEach(
    candidates,
    (dir) =>
      Effect.gen(function* () {
        const at = yield* real(dir)
        const places = yield* placesOf(at, real)

        if (places === undefined || places.length === 0) return undefined
        const projectId = owners.get(places[0]!.main)

        if (projectId === undefined || places.some((place) => owners.get(place.main) !== projectId)) return undefined

        return { at, projectId, places }
      }),
    { concurrency: WORKTREE_CONCURRENCY },
  )).filter((entry) => entry !== undefined)

  if (matched.length === 0) return emptyProjects()

  const sessionsAt = new Map<string, Array<WorktreeSession & { readonly projectId: string }>>(
    matched.map(({ at }) => [at, []]),
  )

  for (const row of yield* sessionStore.worktreeSessions()) {
    const listed = sessionsAt.get(yield* real(row.directory))

    if (listed === undefined) continue
    listed.push({
      sessionId: row.id,
      title: row.title,
      status: row.endedAt === null ? "live" : "archived",
      projectId: row.projectId,
    })
  }

  const entries = yield* Effect.forEach(
    matched,
    ({ at, projectId, places }) =>
      Effect.gen(function* () {
        const repositories = yield* Effect.forEach(places, (place) => repositoryAt(place.folder), {
          concurrency: WORKTREE_CONCURRENCY,
        })

        const sessions = (sessionsAt.get(at) ?? [])
          .filter((s) => s.projectId === projectId)
          .map(({ sessionId, title, status }): WorktreeSession => ({ sessionId, title, status }))
          .sort((a, b) => a.sessionId.localeCompare(b.sessionId))

        return { projectId, worktree: { path: at, repositories, sessions } }
      }),
    { concurrency: WORKTREE_CONCURRENCY },
  )

  const grouped = Map.groupBy(entries, (entry) => entry.projectId)

  const projects: WorktreeProject[] = []

  for (const row of chosen) {
    const worktrees = byPath((grouped.get(row.id) ?? []).map((entry) => entry.worktree))

    if (worktrees.length === 0 && project === undefined) continue
    projects.push({ projectId: row.id, directory: row.directory, worktrees })
  }

  return projects
})
