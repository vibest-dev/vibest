import { callerKind } from "@vibest/core/caller"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Identity } from "@vibest/core/identity"
import { IssueStore } from "@vibest/core/issue/store"
import { PluginLoader, pluginLoaderNode } from "@vibest/core/plugin/sources"
import { cloneDestination } from "@vibest/core/project/clone"
import { listProjectRepositories } from "@vibest/core/project/create"
import { locateProject, resolveProject } from "@vibest/core/project/identity"
import { RepositoryUrl, repositoryIdentity } from "@vibest/core/project/repository-url"
import { ProjectStore } from "@vibest/core/project/store"
import type { RemoteScope } from "@vibest/core/remote/sql"
import { Runtimes } from "@vibest/core/runtime/registry"
import { defaultSessionName } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import type { RemoteEdge } from "@vibest/protocol/groups/remote"
import type { RunPayload } from "@vibest/protocol/payloads"
import { REMOTE_BY_USER } from "@vibest/protocol/protocol"
import type { SessionInfo } from "@vibest/protocol/schemas"
import { address, randomId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { type ListedMachine, MachineFailed, PROMPT_MAX, PromptTooLarge } from "@vibest/schema/machine"
import { MAX_LIMIT } from "@vibest/schema/page"
import { ProjectCloneFailed } from "@vibest/schema/project"
import type { SessionStart } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Data, Duration, Effect, FileSystem, Layer, Option, Path, Predicate, Stream } from "effect"

import { Address } from "./address.ts"
import { Machines } from "./machines.ts"

export * as Remote from "./remote.ts"

export type ListScope =
  | { readonly _tag: "All" }
  | { readonly _tag: "Project"; readonly id: string }
  | ({ readonly _tag: "Remote" } & RemoteScope)

export const ListScope = Data.taggedEnum<ListScope>()

export type Links = {
  readonly from: ReadonlyArray<string>
  readonly to: ReadonlyArray<string>
  readonly with: ReadonlyArray<string>
}

const refusedOnAnotherMachine = (input: RunPayload) =>
  [
    input.env !== undefined ? "--env is not sent to another machine" : undefined,
    input.worktree !== undefined
      ? "--worktree does not go with --machine: the directory is on this machine"
      : undefined,
    input.split !== undefined ? "--split does not go with --machine: its pane is on this machine" : undefined,
    input.runtimeSession !== undefined ? "--runtime-session is not sent to another machine" : undefined,
  ].filter((line) => line !== undefined)

const LIST_BOUND = Duration.seconds(3)

type Away = {
  readonly machine: ListedMachine
  readonly sessions: ReadonlyArray<SessionInfo>
  readonly end?: SessionInfo | undefined
}

const make = Effect.gen(function* () {
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
  const issueStore = yield* IssueStore.Service
  const machines = yield* Machines.Service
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

  const view = (name: string, rows: ReadonlyArray<SessionInfo>) =>
    Effect.gen(function* () {
      const shown = yield* Address.localized(sessionStore, name, yield* machines.viewSessions(name, rows))
      const refs = yield* issueStore.refsOf(shown.map((row) => row.sessionId))

      return shown.map((row) => ({ ...row, issues: refs.get(row.sessionId) ?? [] }))
    })

  const pin = Effect.fn("Remote.pin")(
    function* (projectId: string) {
      const repositories = yield* projectStore.projectRemote(projectId)
      const directory = yield* projectStore.projectDirectory(projectId)

      const folders =
        directory !== undefined
          ? yield* listProjectRepositories(directory).pipe(
              provided,
              Effect.mapError((e) => new MachineFailed({ message: `cannot read ${directory}: ${e.message}` })),
            )
          : undefined

      const pinned = Effect.fn("Remote.pinned")(function* (path: string, remote: string | undefined) {
        if (remote === undefined)
          return yield* new MachineFailed({
            message: `${path} has no remote with a network URL; another machine finds its checkout by the remote URL`,
          })

        const commit = yield* git
          .head(path)
          .pipe(Effect.mapError((e) => new MachineFailed({ message: `cannot read HEAD of ${path}: ${e.message}` })))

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
              : yield* new MachineFailed({ message: "the project has no repository another machine can run in" })

      return sent satisfies SessionStart
    },
    Effect.provideService(RepositoryUrl.Service, sshHosts),
  )

  const edgesTo = (method: "remote.link" | "remote.unlink") => (machine: string, edges: ReadonlyArray<RemoteEdge>) =>
    machines.ask(machine, method, (client) => client["server.remote"][method]({ payload: { edges } }))

  return {
    remove: Effect.fn("Remote.remove")((name: string) => machines.remove(name)),

    link: Effect.fn("Remote.link")(edgesTo("remote.link")),

    unlink: Effect.fn("Remote.unlink")(edgesTo("remote.unlink")),

    clone: (input: { readonly url: string; readonly directory?: string | undefined }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const { dest } = yield* cloneDestination(input.url, input.directory).pipe(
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
    ) {
      if (Predicate.isTagged(scope, "Remote")) return { sessions: [], machines: [], ends: [] }

      const each = yield* Effect.forEach(
        yield* machines.states,
        (info): Effect.Effect<Away> =>
          !Predicate.isTagged(scope, "Project")
            ? Effect.succeed({ machine: info, sessions: [] })
            : Effect.gen(function* () {
                const rows: Array<SessionInfo> = []
                let cursor = page?.cursor

                while (true) {
                  const got = yield* machines.ask(
                    info.name,
                    "session.list",
                    (client) =>
                      client["server.session"]["session.list"]({
                        headers: {},
                        query: {
                          ...(stopped !== undefined && { stopped }),
                          limit: page?.limit ?? MAX_LIMIT,
                          ...(cursor !== undefined && { cursor }),
                        },
                      }),
                    { project: scope.id, by: REMOTE_BY_USER },
                  )

                  rows.push(...got.data)
                  cursor = got.cursor.next

                  if (cursor === undefined || page !== undefined) return { rows, more: cursor !== undefined }
                }
              }).pipe(
                Effect.timeoutOption(LIST_BOUND),
                Effect.orElseSucceed(() => Option.none<{ rows: Array<SessionInfo>; more: boolean }>()),
                Effect.flatMap((got): Effect.Effect<Away> =>
                  Option.isNone(got)
                    ? Effect.succeed({ machine: info, sessions: [] })
                    : Effect.map(view(info.name, got.value.rows), (sessions) => ({
                        machine: info,
                        sessions,
                        end: got.value.more ? sessions.at(-1) : undefined,
                      })),
                ),
              ),
        { concurrency: "unbounded" },
      )

      return {
        sessions: each.flatMap((e) => e.sessions),
        machines: yield* machines.states,
        ends: each.flatMap((e) => (e.end === undefined ? [] : [e.end])),
      }
    }),

    liveSessions: Effect.fn("Remote.liveSessions")(function* (machine: string, project: string) {
      const found: Array<SessionInfo> = []
      let cursor: string | undefined

      do {
        const page = yield* machines
          .ask(
            machine,
            "session.list",
            (client) =>
              client["server.session"]["session.list"]({
                headers: {},
                query: { limit: MAX_LIMIT, ...(cursor !== undefined && { cursor }) },
              }),
            { project, by: REMOTE_BY_USER },
          )
          .pipe(
            Effect.catchTags({
              IssueNotFound: Effect.die,
              AmbiguousIssue: Effect.die,
              InvalidIssue: Effect.die,
              InvalidCursor: Effect.die,
            }),
          )

        found.push(...page.data)
        cursor = page.cursor.next
      } while (cursor !== undefined)

      return found
    }),

    run: Effect.fn("Remote.run")(function* (
      machine: string,
      input: RunPayload,
      from: { readonly project: string; readonly session: string },
    ) {
      const refused = refusedOnAnotherMachine(input)

      if (refused.length > 0) return yield* new MachineFailed({ message: refused.join("; ") })
      const bytes = new TextEncoder().encode(input.prompt).length

      if (bytes > PROMPT_MAX) return yield* new PromptTooLarge({ bytes })
      const start = { ...(yield* pin(from.project)), ...(input.project !== undefined && { project: input.project }) }
      const runtime = input.runtime ?? callerKind(yield* runtimes.callers, input.callerEnv)
      const viewer = runtime === undefined ? undefined : (yield* runtimes.all).find((r) => r.id === runtime)

      const ready =
        viewer?.locate === undefined || runtime === undefined
          ? undefined
          : yield* machines.ensure(machine, runtime, new Map(), true)

      const ran = yield* machines.ask(
        machine,
        "remote.run",
        (client) =>
          client["server.remote"]["remote.run"]({
            payload: {
              ...(input.agent !== undefined && { agent: input.agent }),
              title: input.title ?? defaultSessionName(input.prompt),
              ...(input.harness !== undefined && { harness: input.harness }),
              ...(input.provider !== undefined && { provider: input.provider }),
              ...(input.model !== undefined && { model: input.model }),
              ...(runtime !== undefined && { runtime }),
              start,
              prompt: input.prompt,
              ...(input.files !== undefined && { files: input.files }),
              request: input.request ?? randomId(),
            },
          }),
        { project: from.project, by: from.session },
      )

      return {
        ...ran,
        sessionId: address(machine, ran.sessionId),
        machine,
        ...(ready?.note !== undefined && { notes: [{ message: ready.note }] }),
      }
    }),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Remote") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [
    ProjectStore.node,
    SessionStore.node,
    IssueStore.node,
    Git.node,
    Machines.node,
    Runtimes.node,
    Identity.node,
    RepositoryUrl.node,
    PlatformNode.fileSystem,
    PlatformNode.path,
    PlatformNode.layout,
    PlatformNode.digest,
    pluginLoaderNode,
  ],
})
