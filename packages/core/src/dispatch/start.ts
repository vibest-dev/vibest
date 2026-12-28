import { ALLOCATION_LEAF, inside, Layout } from "@vibest/schema/layout"
import { ExecutionAllocationFailed, NoRuntime } from "@vibest/schema/session"
import { Effect, FileSystem, Path, Predicate, Ref } from "effect"
import { SecureRandom } from "effect/crypto"
import { Hex } from "effect/encoding"

import { type ProcessStart, type SessionRow } from "../database/rows.ts"
import { Harnesses } from "../harness/registry.ts"
import { ALLOCATION_NAME_ATTEMPTS, safeRepositoryDirectory } from "../paths.ts"
import { type Routing } from "../plugin.ts"
import {
  createIsolatedWorktrees,
  discardIsolatedWorktrees,
  listProjectRepositories,
  outsideGit,
  type PinnedFolder,
} from "../project/create.ts"
import { Runtimes } from "../runtime/registry.ts"
import { type Attachment, Attachments } from "../session/attachments.ts"
import { worktreeItsAgentsStartFrom } from "../session/hand-made-worktree.ts"
import { SessionStore } from "../session/store.ts"
import {
  addWorktree,
  allocationParentBlocked,
  copyIncluded,
  removeWorktree,
  repositoryDirectoryName,
} from "../worktree.ts"
import { Git } from "../worktree/git.ts"
import { WorktreeLocation } from "../worktree/location.ts"

export const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const runtimes = yield* Runtimes.Service
  const harnesses = yield* Harnesses.Service
  const attachments = yield* Attachments.Service
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const secureRandom = yield* SecureRandom.SecureRandom
  const git = yield* Git.Service
  const location = yield* WorktreeLocation.Service

  const startOf = (session: SessionRow, routing: Routing | undefined) =>
    Effect.gen(function* () {
      const { harness, provider, model, runtime } = session.choice
      const conversation = (yield* sessionStore.conversationOf(session.id, harness, provider))?.conversation

      const resume =
        conversation ??
        (harnesses.find(harness)?.ownHarnessSessionId === true ? yield* secureRandom.uuidV4() : undefined)

      return {
        harness,
        ...(provider !== null && { provider }),
        ...(model !== null && { model }),
        ...(routing !== undefined && { routing }),
        runtime,
        ...(resume !== undefined && { resume }),
      } satisfies ProcessStart
    })

  const provided = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Git.Service>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(Git.Service, git),
    )

  const chosenRuntime = (decision: { readonly runtime: string | undefined }) =>
    Effect.gen(function* () {
      if (decision.runtime === undefined) {
        const list = (yield* runtimes.statuses)
          .map(
            ({ runtime, status }) =>
              `${runtime.id}: ${status.status}${"reason" in status ? ` (${status.reason})` : ""}`,
          )
          .join("; ")

        return yield* new NoRuntime({
          message: `no terminal runtime was chosen for this start (${list || "none is loaded"})`,
        })
      }

      const rt = yield* runtimes.choose(decision.runtime)
      yield* runtimes.online(rt)

      return rt
    })

  const attach = (projectId: string, id: string, given: ReadonlyArray<Attachment>) =>
    Effect.gen(function* () {
      const drop =
        given.length === 0
          ? Effect.void
          : fs.remove(layout.sessionFolder(projectId, id), { recursive: true, force: true }).pipe(Effect.ignore)

      const owned = yield* Ref.make(false)

      const files = yield* Effect.acquireRelease(
        attachments.add({ projectId, id }, given).pipe(
          Effect.onError(() => drop),
          Effect.mapError(
            (e) => new ExecutionAllocationFailed({ message: `cannot copy the attached files: ${e.message}` }),
          ),
        ),
        () => Ref.get(owned).pipe(Effect.flatMap((kept) => (kept ? Effect.void : drop))),
      )

      return { files, owned }
    })

  const reserveWorktree = (root: string, folders: boolean) =>
    Effect.gen(function* () {
      const refuse = (message: string) => new ExecutionAllocationFailed({ message })

      const repository = folders
        ? path.basename(root)
        : yield* repositoryDirectoryName(root).pipe(Effect.mapError(allocating))

      if (!safeRepositoryDirectory(repository))
        return yield* refuse(
          `repository name ${JSON.stringify(repository)} cannot be a directory under worktrees (empty, unsafe, or a session id)`,
        )
      const parent = yield* location.parentFor(root)

      if (parent !== layout.worktrees) {
        const exists = (dir: string) => fs.exists(dir).pipe(Effect.mapError((e) => refuse(`${dir}: ${e.message}`)))

        if (!(yield* exists(parent))) {
          if (!(yield* exists(path.dirname(parent))))
            return yield* refuse(
              `worktree.directory in vibest.json resolves to ${parent}, which does not exist and cannot be created (is its volume mounted?)`,
            )
          yield* fs.makeDirectory(parent).pipe(Effect.mapError((e) => refuse(`${parent}: ${e.message}`)))
        }
      }

      const parentPath = inside(path, parent, repository)

      if (
        yield* allocationParentBlocked(parentPath).pipe(Effect.mapError((e) => refuse(`${parentPath}: ${e.message}`)))
      )
        return yield* refuse(`refusing to allocate inside ${parentPath}: it is an existing worktree or not a directory`)
      yield* fs.makeDirectory(parentPath, { recursive: true }).pipe(Effect.mapError((e) => refuse(e.message)))

      for (let i = 0; i < ALLOCATION_NAME_ATTEMPTS; i++) {
        const candidate = Hex.encode(yield* secureRandom.randomBytes(2))

        if (!ALLOCATION_LEAF.test(candidate)) continue
        const where = inside(path, parent, repository, candidate)

        if (yield* sessionStore.directoryRecorded(where)) continue

        const made = yield* fs.makeDirectory(where).pipe(
          Effect.as(true),
          Effect.catchTag("PlatformError", (e) =>
            Predicate.isTagged(e.reason, "AlreadyExists")
              ? Effect.succeed(false)
              : Effect.fail(refuse(`${where}: ${e.message}`)),
          ),
        )

        if (made) return where
      }

      return yield* refuse(
        `no unused 4-hex worktree name under ${repository} after ${ALLOCATION_NAME_ATTEMPTS} attempts`,
      )
    })

  const allocating = (e: { readonly message: string; readonly action?: string }) =>
    new ExecutionAllocationFailed({ message: e.message, ...(e.action !== undefined && { action: e.action }) })

  const undoUnlessOwned = <A, E, R>(
    acquire: Effect.Effect<A, E, R>,
    owned: Ref.Ref<boolean>,
    undo: (a: A) => Effect.Effect<unknown, unknown, FileSystem.FileSystem | Path.Path | Git.Service>,
  ) =>
    Effect.acquireRelease(acquire, (a) =>
      Ref.get(owned).pipe(Effect.flatMap((kept) => (kept ? Effect.void : provided(Effect.ignore(undo(a)))))),
    )

  const headOfHandMadeWorktree = (creator: string | undefined, root: string) =>
    Effect.gen(function* () {
      const worktree =
        creator === undefined ? undefined : yield* worktreeItsAgentsStartFrom(sessionStore, location)(creator, root)

      return worktree === undefined ? undefined : yield* git.head(worktree).pipe(Effect.mapError(allocating))
    })

  const prepare = (
    root: string,
    pin: {
      readonly base?: string | undefined
      readonly commit?: string | undefined
      readonly folders?: ReadonlyArray<PinnedFolder> | undefined
      readonly creator?: string | undefined
    },
    owned: Ref.Ref<boolean>,
  ) =>
    Effect.gen(function* () {
      const listed = yield* listProjectRepositories(root).pipe(
        Effect.mapError((e) => new ExecutionAllocationFailed({ message: `${root}: ${e.message}` })),
      )

      const folders = pin.folders ?? listed
      const { base } = pin

      if (folders === undefined && (yield* outsideGit(root))) {
        if (base === undefined) return root

        return yield* new ExecutionAllocationFailed({
          message: `--worktree-base ${base}: this project is not a git repository and gets no worktree; leave --worktree-base out`,
        })
      }

      if (base !== undefined && folders)
        return yield* new ExecutionAllocationFailed({
          message: `--worktree-base ${base}: this project has several repositories; leave --worktree-base out`,
        })

      const commit =
        base === undefined
          ? (pin.commit ?? (yield* headOfHandMadeWorktree(pin.creator, root)))
          : yield* git
              .startCommit(root, base)
              .pipe(
                Effect.mapError(
                  (e) => new ExecutionAllocationFailed({ message: `--worktree-base ${base}: ${e.message}` }),
                ),
              )

      const cwd = yield* undoUnlessOwned(reserveWorktree(root, listed !== undefined), owned, (reserved) =>
        fs.remove(reserved, { recursive: true }),
      )

      if (folders)
        yield* undoUnlessOwned(createIsolatedWorktrees(folders, cwd).pipe(Effect.mapError(allocating)), owned, () =>
          discardIsolatedWorktrees(cwd),
        )
      else
        yield* undoUnlessOwned(addWorktree(root, cwd, commit).pipe(Effect.mapError(allocating)), owned, () =>
          removeWorktree(root, cwd),
        )

      if (!folders) yield* copyIncluded(root, cwd).pipe(Effect.mapError(allocating))

      return cwd
    })

  return { startOf, provided, chosenRuntime, attach, allocating, prepare }
})
