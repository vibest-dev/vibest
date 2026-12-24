import { Environment, EnvironmentFailed, PROMPT_MAX, PromptTooLarge } from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import { MAX_LIMIT } from "@vibest/schema/page"
import { ProjectCloneFailed } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import type { SessionStart } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Data, Duration, Effect, FileSystem, Layer, Option, Path, Predicate, Stream } from "effect"
import { SecureRandom } from "effect/crypto"

import { callerKind } from "../caller.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Identity } from "../identity.ts"
import { PluginLoader, pluginLoaderNode } from "../plugin/sources.ts"
import { cloneDestination } from "../project/clone.ts"
import { listProjectRepositories } from "../project/create.ts"
import { locateProject, resolveProject } from "../project/identity.ts"
import { RepositoryUrl, repositoryIdentity } from "../project/repository-url.ts"
import { ProjectStore } from "../project/store.ts"
import type { RemoteScope } from "../remote/sql.ts"
import { Runtimes } from "../runtime/registry.ts"
import type { Search } from "../search.ts"
import { defaultSessionName } from "../session.ts"
import { Git } from "../worktree/git.ts"
import { Environments } from "./environments.ts"

export * as Remote from "./remote.ts"

export type ListScope =
  | { readonly _tag: "All" }
  | { readonly _tag: "Project"; readonly id: string; readonly session?: string | undefined }
  | ({ readonly _tag: "Remote" } & RemoteScope)

export const ListScope = Data.taggedEnum<ListScope>()

export type Links = {
  readonly from: ReadonlyArray<string>
  readonly to: ReadonlyArray<string>
  readonly with: ReadonlyArray<string>
}

const refusedOnAnotherEnvironment = (input: Session.RunInput) =>
  [
    input.env !== undefined ? "--env is not sent to another environment" : undefined,
    input.worktreeSessionId !== undefined
      ? "--worktree does not go with --environment: the directory is on this environment"
      : undefined,
    input.splitSessionId !== undefined
      ? "--split does not go with --environment: its pane is on this environment"
      : undefined,
    input.runtimeSessionId !== undefined ? "--runtime-session is not sent to another environment" : undefined,
  ].filter((line) => line !== undefined)

const LIST_BOUND = Duration.seconds(3)

type Away = {
  readonly sessions: ReadonlyArray<Session.Info>
  readonly end?: Session.Info | undefined
}

const make = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom
  const projectStore = yield* ProjectStore.Service
  const environments = yield* Environments.Service
  const self = yield* Identity.Service
  const git = yield* Git.Service
  const runtimes = yield* Runtimes.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const layout = yield* Layout
  const loader = yield* PluginLoader
  const sshHosts = yield* RepositoryUrl.Service

  const provided = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Git.Service>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(Git.Service, git),
    )

  const pin = Effect.fn("Remote.pin")(
    function* (projectId: string) {
      const repositories = yield* projectStore.projectRemote(projectId)
      const directory = yield* projectStore.projectDirectory(projectId)

      const folders =
        directory !== undefined
          ? yield* listProjectRepositories(directory).pipe(
              provided,
              Effect.mapError((e) => new EnvironmentFailed({ message: `cannot read ${directory}: ${e.message}` })),
            )
          : undefined

      const pinned = Effect.fn("Remote.pinned")(function* (path: string, remote: string | undefined) {
        if (remote === undefined)
          return yield* new EnvironmentFailed({
            message: `${path} has no remote with a network URL; another environment finds its checkout by the remote URL`,
          })

        const commit = yield* git
          .head(path)
          .pipe(Effect.mapError((e) => new EnvironmentFailed({ message: `cannot read HEAD of ${path}: ${e.message}` })))

        const identity = yield* repositoryIdentity(remote)

        return { repository: remote, ...(identity !== undefined && { identity }), commit }
      })

      const only = repositories[0]
      const child = folders?.length === 1 ? folders[0] : undefined

      const sent =
        folders !== undefined && folders.length > 1
          ? {
              repositories: yield* Effect.forEach(folders, (folder) =>
                git.remoteUrl(folder.path).pipe(
                  Effect.flatMap((remote) => pinned(folder.path, remote)),
                  Effect.map((entry) => ({ folder: folder.name, ...entry })),
                ),
              ),
            }
          : child !== undefined
            ? yield* pinned(child.path, yield* git.remoteUrl(child.path))
            : folders === undefined && repositories.length === 1 && only !== undefined
              ? yield* pinned(only.path, yield* git.remoteUrl(only.path))
              : yield* new EnvironmentFailed({
                  message: "the project has no repository another environment can run in",
                })

      return sent satisfies SessionStart
    },
    Effect.provideService(RepositoryUrl.Service, sshHosts),
  )

  const edgesTo =
    (method: "remote.link" | "remote.unlink") => (environmentId: Environment.Id, edges: ReadonlyArray<Session.Edge>) =>
      environments.ask(environmentId, method, (link) =>
        method === "remote.link" ? link.link(edges) : link.unlink(edges),
      )

  return {
    link: Effect.fn("Remote.link")(edgesTo("remote.link")),

    unlink: Effect.fn("Remote.unlink")(edgesTo("remote.unlink")),

    clone: (input: { readonly url: string; readonly directory?: string | undefined }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const dest = yield* cloneDestination(input.url, input.directory).pipe(
            Effect.provideService(Layout, layout),
            Effect.provideService(PluginLoader, loader),
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          )

          const failed = (e: { readonly message: string }) =>
            new ProjectCloneFailed({ message: `git clone ${input.url}: ${e.message}` })

          const added = locateProject(dest).pipe(
            provided,
            Effect.flatMap((at) => resolveProject(projectStore, at)),
            Effect.map((project) => ({ projectId: project.id, directory: project.directory })),
            Effect.mapError(failed),
          )

          return Stream.concat(
            Stream.make({ progress: `cloning ${input.url} into ${dest} on ${self.name}` }),
            Stream.concat(
              git.clone(input.url, dest).pipe(
                Stream.map((progress) => ({ progress })),
                Stream.mapError(failed),
              ),
              Stream.fromEffect(added),
            ),
          )
        }),
      ),

    list: Effect.fn("Remote.list")(function* (
      scope: ListScope,
      stopped: boolean | undefined,
      page?: { readonly limit?: number | undefined; readonly cursor?: string | undefined },
      members?: ReadonlyArray<Session.Ref>,
    ) {
      if (Predicate.isTagged(scope, "Remote"))
        return scope.project === "" && scope.session === undefined
          ? { sessions: [], environments: yield* environments.states, ends: [] }
          : { sessions: [], environments: [], ends: [] }

      const caller = Predicate.isTagged(scope, "Project")
        ? { projectId: scope.id, ...(scope.session !== undefined && { sessionId: scope.session }) }
        : undefined

      const each = yield* Effect.forEach(
        yield* environments.states,
        (info): Effect.Effect<Away> => {
          if (caller === undefined) return Effect.succeed({ sessions: [] })

          const wanted =
            members === undefined
              ? undefined
              : new Set(members.flatMap((ref) => (ref.environmentId === info.environmentId ? [ref.sessionId] : [])))

          if (wanted !== undefined && wanted.size === 0) return Effect.succeed({ sessions: [] })

          return Effect.gen(function* () {
            const rows: Array<Session.Info> = []
            const found = new Set<string>()
            let cursor = page?.cursor

            while (true) {
              const got = yield* environments.ask(info.environmentId, "session.list", (link) =>
                link.sessions(
                  {
                    stopped,
                    limit: wanted === undefined ? (page?.limit ?? MAX_LIMIT) : MAX_LIMIT,
                    cursor,
                  },
                  caller,
                ),
              )

              if (wanted === undefined) {
                rows.push(...got.data)
                cursor = got.cursor.next

                if (cursor === undefined || page !== undefined) return { rows, more: cursor !== undefined }
                continue
              }

              for (const row of got.data) {
                if (!wanted.has(row.sessionId)) continue
                rows.push(row)
                found.add(row.sessionId)
              }

              cursor = got.cursor.next

              if (cursor === undefined || found.size === wanted.size) return { rows, more: false }
            }
          }).pipe(
            Effect.timeoutOption(LIST_BOUND),
            Effect.orElseSucceed(() => Option.none<{ rows: Array<Session.Info>; more: boolean }>()),
            Effect.flatMap((got): Effect.Effect<Away> =>
              Option.isNone(got)
                ? Effect.succeed({ sessions: [] })
                : Effect.map(environments.viewSessions(info.environmentId, got.value.rows), (sessions) => ({
                    sessions,
                    end: got.value.more ? sessions.at(-1) : undefined,
                  })),
            ),
          )
        },
        { concurrency: "unbounded" },
      )

      return {
        sessions: each.flatMap((e) => e.sessions),
        environments: yield* environments.states,
        ends: each.flatMap((e) => (e.end === undefined ? [] : [e.end])),
      }
    }),

    search: Effect.fn("Remote.search")(function* (query: string) {
      return yield* Effect.forEach(
        yield* environments.states,
        ({ environmentId, name }) => {
          const unanswered = (message: string): Search.Answer => ({
            data: [],
            unread: 0,
            unanswered: [{ environmentId, name, message }],
          })

          return environments
            .ask(environmentId, "experimental.session.search", (link) => link.search(query))
            .pipe(
              Effect.timeoutOption(LIST_BOUND),
              Effect.map(Option.getOrElse(() => unanswered(`${name} did not answer in time`))),
              Effect.catch((e) => Effect.succeed(unanswered(e.message))),
            )
        },
        { concurrency: "unbounded" },
      )
    }),

    liveSessions: Effect.fn("Remote.liveSessions")(function* (environmentId: Environment.Id, project: string) {
      const found: Array<Session.Info> = []
      let cursor: string | undefined

      do {
        const asked = cursor

        const page = yield* environments
          .ask(environmentId, "session.list", (link) =>
            link.sessions({ limit: MAX_LIMIT, cursor: asked }, { projectId: project }),
          )
          .pipe(Effect.catchTag("InvalidCursor", Effect.die))

        found.push(...page.data)
        cursor = page.cursor.next
      } while (cursor !== undefined)

      return found
    }),

    run: Effect.fn("Remote.run")(function* (
      environmentId: Environment.Id,
      input: Session.RunInput,
      from: { readonly project: string; readonly session: string },
    ) {
      const refused = refusedOnAnotherEnvironment(input)

      if (refused.length > 0) return yield* new EnvironmentFailed({ message: refused.join("; ") })
      const bytes = new TextEncoder().encode(input.prompt).length

      if (bytes > PROMPT_MAX) return yield* new PromptTooLarge({ bytes })

      const start = {
        ...(yield* pin(from.project)),
        ...(input.projectId !== undefined && { projectId: input.projectId }),
      }

      const runtime = input.runtime ?? callerKind(yield* runtimes.callers, input.callerEnv)
      const viewer = runtime === undefined ? undefined : (yield* runtimes.all).find((r) => r.id === runtime)

      const ready =
        viewer?.locate === undefined || runtime === undefined
          ? undefined
          : yield* environments.ensure(environmentId, runtime)

      const ran = yield* environments.ask(environmentId, "remote.run", (link) =>
        Effect.gen(function* () {
          return yield* link.run(
            {
              ...(input.agent !== undefined && { agent: input.agent }),
              title: input.title ?? defaultSessionName(input.prompt),
              ...(input.harness !== undefined && { harness: input.harness }),
              ...(input.provider !== undefined && { provider: input.provider }),
              ...(input.model !== undefined && { model: input.model }),
              ...(runtime !== undefined && { runtime }),
              start,
              prompt: input.prompt,
              ...(input.files !== undefined && { files: input.files }),
              requestId: input.requestId ?? (yield* random.uuidV4()),
            },
            { projectId: from.project, sessionId: from.session },
          )
        }),
      )

      return {
        sessionId: ran.sessionId,
        environmentId,
        ...(ready?.note !== undefined && { notes: [{ message: ready.note }] }),
      }
    }),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Remote") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [
    ProjectStore.node,
    Git.node,
    Environments.node,
    Runtimes.node,
    Identity.node,
    RepositoryUrl.node,
    PlatformNode.fileSystem,
    PlatformNode.path,
    PlatformNode.layout,
    PlatformNode.digest,
    PlatformNode.secureRandom,
    pluginLoaderNode,
  ],
})
