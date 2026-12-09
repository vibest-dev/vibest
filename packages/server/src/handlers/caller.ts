import { type AgentMcpScope, mcpDisallowedMessage, sessionMcpScope } from "@vibest/core/agent/mcp-scope"
import { Agents } from "@vibest/core/agent/registry"
import { callerTarget, filterCallerEnv } from "@vibest/core/caller"
import { knownProject, locateProject, resolveProject } from "@vibest/core/project/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { Runtimes } from "@vibest/core/runtime/registry"
import { SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import type { ACCESS } from "@vibest/protocol/access"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller, type CallerIdentity } from "@vibest/protocol/middleware"
import { PROJECT_HEADER } from "@vibest/protocol/protocol"
import { NoSuchProject } from "@vibest/schema/project"
import { AmbiguousSession } from "@vibest/schema/session"
import { Context, Effect, FileSystem, Layer, Option, Path, Predicate, type Result } from "effect"

import { userRefused } from "../gates.ts"

type Access = typeof ACCESS

type Allowed<K extends keyof Access> = Access[K] extends readonly unknown[] ? Access[K][number] : Access[K]

export type MethodOf<A> = {
  [K in keyof Access]: [Extract<Allowed<K>, A>] extends [never] ? never : K
}[keyof Access]

export type Agent = Extract<CallerIdentity, { _tag: "Cli" | "Ui" | "Session" }>

export const localMatches = <E>(lookup: Result.Result<string, E | AmbiguousSession>): ReadonlyArray<string> =>
  Predicate.isTagged(lookup, "Success")
    ? [lookup.success]
    : Predicate.isTagged(lookup.failure, "AmbiguousSession")
      ? lookup.failure.matches
      : []

export const oneRemoteMatch = <M>(
  prefix: string,
  local: ReadonlyArray<string>,
  remote: ReadonlyArray<M>,
  idOf: (match: M) => string,
) =>
  local.length > 0 || remote.length > 1
    ? Effect.fail(new AmbiguousSession({ prefix, matches: [...local, ...remote.map(idOf)] }))
    : Effect.succeed(remote[0]!)

export const make = Effect.gen(function* () {
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
  const agents = yield* Agents.Service
  const runtimes = yield* Runtimes.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const git = yield* Git.Service

  const agent = (method: MethodOf<"agent" | "owner">) =>
    Effect.gen(function* () {
      const c = yield* Caller

      if (Predicate.isTagged(c, "Cli") || Predicate.isTagged(c, "Ui") || Predicate.isTagged(c, "Session")) return c

      return yield* new Forbidden({
        method,
        message: `only the user or a session calls ${method}`,
      })
    })

  const atProject = (directory: string) =>
    locateProject(directory).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(Git.Service, git),
      Effect.catchIf(
        (error) => !Predicate.isTagged(error, "NotInRepository"),
        (error) => Effect.die(error),
      ),
    )

  const openAt = (directory: string) =>
    atProject(directory).pipe(Effect.flatMap((at) => resolveProject(projectStore, at)))

  const knownAt = (directory: string) =>
    atProject(directory).pipe(Effect.flatMap((at) => knownProject(projectStore, at)))

  const project = (method: MethodOf<"agent" | "owner" | "user" | "cli">) =>
    Effect.gen(function* () {
      const c = yield* Caller

      if (Predicate.isTagged(c, "Remote"))
        return yield* new Forbidden({ method, message: `only the user or a session calls ${method}` })

      if (c.projectId === undefined)
        return yield* new Forbidden({
          method,
          message: `${method} acts on a project: run it in a project's folder, or send ${PROJECT_HEADER}`,
        })
      const directory = yield* projectStore.projectDirectory(c.projectId)

      if (directory === undefined) return yield* new NoSuchProject({ project: c.projectId })

      return { id: c.projectId, directory }
    })

  const readProject = (method: MethodOf<"agent" | "owner" | "user">) =>
    Effect.flatMap(Caller, (c) =>
      !Predicate.isTagged(c, "Remote") && c.projectId === undefined ? Effect.succeed(undefined) : project(method),
    )

  const machineFromCaller = (
    method: "session.launch" | "session.run",
    input: {
      readonly callerEnv: Readonly<Record<string, string>>
      readonly runtime?: string | undefined
      readonly runtimeSession?: string | undefined
    },
  ) =>
    Effect.gen(function* () {
      const specs = yield* runtimes.callers
      const at = callerTarget(specs, filterCallerEnv(specs, input.callerEnv), input.runtime, input.runtimeSession)

      if ("refused" in at) return yield* new Forbidden({ method, message: at.refused })

      return { id: "local", ...at }
    })

  const userOnly = (method: MethodOf<"user">) =>
    Effect.flatMap(Caller, (c) =>
      Predicate.isTagged(c, "Cli") || Predicate.isTagged(c, "Ui")
        ? Effect.succeed(c)
        : Effect.fail(new Forbidden({ method, message: userRefused(method) })),
    )

  const self = (method: MethodOf<"self">, id: string) =>
    Effect.gen(function* () {
      const c = yield* Caller

      if (Predicate.isTagged(c, "Session") && c.sessionId === id) return undefined

      return yield* new Forbidden({ method, message: `${method} ${id} runs only in that agent's own terminal` })
    })

  const mcpScope: Effect.Effect<Option.Option<AgentMcpScope>, never, Caller> = Effect.flatMap(Caller, (c) =>
    Predicate.isTagged(c, "Session")
      ? sessionMcpScope(sessionStore, agents, c.sessionId)
      : Effect.succeed(Option.none()),
  )

  const mcpDirectory: Effect.Effect<string | undefined, never, Caller> = Effect.flatMap(Caller, (c) =>
    Predicate.isTagged(c, "Session")
      ? Effect.map(sessionStore.sessionDirectory(c.sessionId), (directory) => directory || undefined)
      : !Predicate.isTagged(c, "Remote") && c.projectId !== undefined
        ? projectStore.projectDirectory(c.projectId)
        : Effect.succeed(undefined),
  )

  const requireMcpServer = (method: string, server: string) =>
    Effect.flatMap(mcpScope, (current) =>
      Option.isSome(current) && !current.value.allowed.has(server)
        ? Effect.fail(
            new Forbidden({
              method,
              message: mcpDisallowedMessage(current.value.agent, server),
            }),
          )
        : Effect.void,
    )

  return {
    agent,
    atProject,
    openAt,
    knownAt,
    project,
    readProject,
    machineFromCaller,
    userOnly,
    self,
    mcpScope,
    mcpDirectory,
    requireMcpServer,
  }
})

export type Checks = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Checks>()("vibest/CallerChecks") {}

export const layer = Layer.effect(Service, make)
