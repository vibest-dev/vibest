import {
  type AgentMcpScope,
  elsewhereMcpScope,
  mcpDisallowedMessage,
  sessionMcpScope,
} from "@vibest/core/agent/mcp-scope"
import { Agents } from "@vibest/core/agent/registry"
import { callerTarget, filterCallerEnv } from "@vibest/core/caller"
import {
  type Located,
  folderToWorkIn,
  holdsEveryFolder,
  knownProject,
  locateKnownOrFolder,
  locateOrFolder,
  locateProject,
  resolveProject,
} from "@vibest/core/project/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { Runtimes } from "@vibest/core/runtime/registry"
import { SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import { WorktreeLocation } from "@vibest/core/worktree/location"
import type { ACCESS } from "@vibest/protocol/access"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller, type CallerIdentity } from "@vibest/protocol/middleware"
import { Environment } from "@vibest/schema/environment"
import type { ActionBy } from "@vibest/schema/error"
import type { SessionActor, UserActor } from "@vibest/schema/event"
import { PROJECT_HEADER } from "@vibest/schema/headers"
import { SessionId } from "@vibest/schema/id"
import { shellQuote } from "@vibest/schema/layout"
import { Project, ProjectNotFound } from "@vibest/schema/project"
import { Context, Effect, FileSystem, Layer, Option, Path, Predicate } from "effect"

type Access = typeof ACCESS

type Allowed<K extends keyof Access> = Access[K] extends readonly unknown[] ? Access[K][number] : Access[K]

export type MethodOf<A> = {
  [K in keyof Access]: [Extract<Allowed<K>, A>] extends [never] ? never : K
}[keyof Access]

export const callingSession = (c: CallerIdentity) =>
  Predicate.isTagged(c, "Session")
    ? { sessionId: c.sessionId, projectId: c.projectId, here: true }
    : Predicate.isTagged(c, "Remote") && c.sessionId !== undefined
      ? { sessionId: c.sessionId, projectId: c.projectId, here: false }
      : undefined

const userActor = (c: CallerIdentity): UserActor => ({
  type: "user",
  ...((Predicate.isTagged(c, "Cli") || Predicate.isTagged(c, "Remote")) && c.declared),
})

export const projectOf = (c: CallerIdentity) => (c.projectId === "" ? undefined : c.projectId)

interface UserOnly {
  readonly why: string
  readonly actionBy: ActionBy
}

const OWN_FILES: UserOnly = {
  why: "shows the person's own files as they are, so only the user may call it: read files and git state in your own shell",
  actionBy: "caller",
}

export const make = Effect.gen(function* () {
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
  const agents = yield* Agents.Service
  const runtimes = yield* Runtimes.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const git = yield* Git.Service
  const remoteStore = yield* RemoteStore.Service
  const location = yield* WorktreeLocation.Service

  const actorOf = (c: CallerIdentity, forwarded?: SessionActor): Effect.Effect<SessionActor | UserActor> =>
    Effect.gen(function* () {
      if (Predicate.isTagged(c, "Session")) return yield* remoteStore.sessionActorOf(c.sessionId)

      if (!Predicate.isTagged(c, "Remote") || (c.sessionId === undefined && forwarded === undefined))
        return userActor(c)

      const sessionId = c.sessionId === undefined ? forwarded!.sessionId : SessionId.make(c.sessionId)

      return {
        ...(forwarded?.sessionId === sessionId && forwarded),
        type: "session",
        sessionId,
        environmentId: Environment.Id.make(c.remoteId),
      } satisfies SessionActor
    })

  const actor = Effect.flatMap(Caller, (c) => actorOf(c))

  const provided = <A, E>(
    effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Git.Service | WorktreeLocation.Service>,
  ) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(Git.Service, git),
      Effect.provideService(WorktreeLocation.Service, location),
    )

  const folderAt = (directory: string) =>
    provided(locateOrFolder(projectStore, directory)).pipe(Effect.catchTag("PlatformError", (e) => Effect.die(e)))

  const attach = <A, E>(at: Located, effect: Effect.Effect<A, E>) =>
    Effect.map(effect, (found) => ({
      ...found,
      inspected:
        at.projectRepositories === undefined ? undefined : { root: at.root, repositories: at.projectRepositories },
    }))

  const openAt = (directory: string) =>
    folderAt(directory).pipe(Effect.flatMap((at) => attach(at, resolveProject(projectStore, at))))

  const upwards = (directory: string): ReadonlyArray<string> => {
    const parent = path.dirname(directory)

    return parent === directory ? [directory] : [directory, ...upwards(parent)]
  }

  const knownDirectory = (directory: string) =>
    Effect.gen(function* () {
      const sessionDir = yield* sessionStore.sessionDirectoryAround(directory)

      if (sessionDir !== undefined && (sessionDir === directory || !(yield* provided(holdsEveryFolder(sessionDir)))))
        return true

      const checks = yield* Effect.forEach(upwards(directory), (place) => location.managed(place, undefined))

      return checks.some(Boolean)
    })

  const knownAt = (directory: string) =>
    provided(locateProject(projectStore, directory, knownDirectory)).pipe(
      Effect.catchTag("PlatformError", (e) => Effect.die(e)),
      Effect.flatMap((at) =>
        at === undefined ? Effect.succeed(undefined) : attach(at, knownProject(projectStore, at)),
      ),
    )

  const inNoProject = (directory: string) =>
    Effect.gen(function* () {
      const c = yield* Caller
      const folder = shellQuote(Predicate.isTagged(c, "Cli") && c.directory === directory ? "." : directory)

      return yield* provided(locateKnownOrFolder(projectStore, directory, knownDirectory)).pipe(
        Effect.catchTag("PlatformError", (e) => Effect.die(e)),
        Effect.match({
          onFailure: ({ message, action }) => ({ message, action }),
          onSuccess: () => ({
            message: `${directory} is in no project`,
            action: `Run vibest project add ${folder} to make it one.`,
          }),
        }),
      )
    })

  const callProject = Effect.flatMap(Caller, (c) => {
    const id = projectOf(c)

    if (id !== undefined || !Predicate.isTagged(c, "Cli") || c.directory === undefined) return Effect.succeed(id)

    return knownAt(c.directory).pipe(
      Effect.map((found) => found?.id),
      Effect.catchTag("NotInRepository", () => Effect.succeed(undefined)),
    )
  })

  const readProject = Effect.gen(function* () {
    const id = yield* callProject

    if (id === undefined) return undefined
    const directory = yield* projectStore.projectDirectory(id)

    if (directory === undefined) return yield* new ProjectNotFound({ projectId: id })

    return { id: Project.Id.make(id), directory }
  })

  const project = (method: MethodOf<"agent" | "owner" | "cli">) =>
    Effect.gen(function* () {
      const found = yield* readProject

      if (found !== undefined) return found
      const c = yield* Caller

      if (Predicate.isTagged(c, "Cli") && c.directory !== undefined)
        return yield* new Forbidden({ method, ...(yield* inNoProject(c.directory)) })

      return yield* new Forbidden({
        method,
        message: `${method} acts on a project: run it in a project's folder, or send ${PROJECT_HEADER}`,
      })
    })

  const folderForNewSession = (projectDirectory: string) =>
    Effect.flatMap(Caller, (c) =>
      Predicate.isTagged(c, "Cli") && c.directory !== undefined
        ? provided(folderToWorkIn(projectDirectory, c.directory))
        : Effect.succeed(projectDirectory),
    )

  const projectOfItem = <E, R>(
    method: MethodOf<"agent" | "owner" | "cli">,
    item: Effect.Effect<{ readonly projectId: string }, E, R>,
  ) =>
    Effect.gen(function* () {
      const isUser = callingSession(yield* Caller) === undefined
      const named = isUser ? yield* readProject : yield* project(method)

      return named === undefined ? (yield* item).projectId : named.id
    })

  const runtimeFromCaller = (
    method: "session.launch" | "session.run",
    input: {
      readonly callerEnv: Readonly<Record<string, string>>
      readonly runtime?: string | undefined
      readonly runtimeSessionId?: string | undefined
    },
  ) =>
    Effect.gen(function* () {
      const specs = yield* runtimes.callers
      const at = callerTarget(specs, filterCallerEnv(specs, input.callerEnv), input.runtime, input.runtimeSessionId)

      if ("refused" in at) return yield* new Forbidden({ method, message: at.refused })

      return at
    })

  const ownProject = Effect.map(Caller, (c) =>
    Predicate.isTagged(c, "Session") ? c.projectId : callingSession(c) === undefined ? undefined : null,
  )

  const inOwnProject = (method: string, projectId: string | undefined) =>
    Effect.flatMap(ownProject, (own) =>
      own === undefined || own === projectId
        ? Effect.void
        : Effect.fail(
            new Forbidden({
              method,
              message:
                own === null
                  ? `${method} acts on this environment's projects, and a session of another environment has none here`
                  : `${method} reaches beyond project ${own}; a session acts only on its own project`,
            }),
          ),
    )

  const userOnly = (method: string, { why, actionBy }: UserOnly = OWN_FILES) =>
    Effect.flatMap(Caller, (c) =>
      callingSession(c) === undefined
        ? Effect.void
        : Effect.fail(
            new Forbidden({
              method,
              message: `${method} ${why}`,
              actionBy,
            }),
          ),
    )

  const sessionInOwnProject = (method: string, sessionId: string) =>
    Effect.flatMap(ownProject, (own) =>
      own === undefined
        ? Effect.void
        : Effect.flatMap(sessionStore.projectOfSession(sessionId), (projectId) => inOwnProject(method, projectId)),
    )

  const mcpScope: Effect.Effect<Option.Option<AgentMcpScope>, never, Caller> = Effect.flatMap(Caller, (c) => {
    const session = callingSession(c)

    if (session === undefined) return Effect.succeed(Option.none())

    return session.here
      ? sessionMcpScope(sessionStore, agents, session.sessionId)
      : Effect.succeed(Option.some(elsewhereMcpScope(session.sessionId)))
  })

  const requireMcpServer = (method: string, server: string) =>
    Effect.flatMap(mcpScope, (current) =>
      Option.isSome(current) && !current.value.allowed.has(server)
        ? Effect.fail(
            new Forbidden({
              method,
              message: mcpDisallowedMessage(current.value, server),
            }),
          )
        : Effect.void,
    )

  return {
    actorOf,
    actor,
    folderAt,
    openAt,
    knownAt,
    inNoProject,
    callProject,
    project,
    folderForNewSession,
    projectOfItem,
    readProject,
    runtimeFromCaller,
    ownProject,
    inOwnProject,
    userOnly,
    sessionInOwnProject,
    mcpScope,
    requireMcpServer,
  }
})

export type Checks = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Checks>()("@vibest/server/CallerChecks") {}

export const layer = Layer.effect(Service, make)
