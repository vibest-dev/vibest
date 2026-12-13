import { address, parseAddress, randomId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { Machine, MachineFailed, PROMPT_MAX, PromptTooLarge } from "@vibest/schema/machine"
import { decodeCursor, encodeCursor, MAX_LIMIT, sessionTie } from "@vibest/schema/page"
import { ProjectCloneFailed } from "@vibest/schema/project"
import { Session } from "@vibest/schema/session"
import type { SessionStart } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Data, Duration, Effect, FileSystem, Layer, Option, Path, Predicate, Schema, Stream } from "effect"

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
import { defaultSessionName } from "../session.ts"
import { SessionStore } from "../session/store.ts"
import { Git } from "../worktree/git.ts"
import { Address } from "./address.ts"
import { Machines } from "./machines.ts"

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

const refusedOnAnotherMachine = (input: Session.RunInput) =>
  [
    input.env !== undefined ? "--env is not sent to another machine" : undefined,
    input.worktreeSessionId !== undefined
      ? "--worktree does not go with --machine: the directory is on this machine"
      : undefined,
    input.splitSessionId !== undefined ? "--split does not go with --machine: its pane is on this machine" : undefined,
    input.runtimeSessionId !== undefined ? "--runtime-session is not sent to another machine" : undefined,
  ].filter((line) => line !== undefined)

const LIST_BOUND = Duration.seconds(3)

export const nativeCursor = (cursor: string | undefined, machine: string) => {
  if (cursor === undefined) return undefined
  const tie = sessionTie(decodeCursor(cursor))

  if (tie === undefined) return cursor
  const [createdAt, key] = tie
  const prefix = `${machine}/`
  const bound = key.startsWith(prefix) ? key.slice(prefix.length) : prefix > key ? "" : "~"

  return encodeCursor([createdAt, bound])
}

const bareMembers = (members: ReadonlyArray<string>, machine: string) => {
  const ids = new Set<string>()

  for (const id of members) {
    const parsed = parseAddress(id)

    if (parsed.machine === machine) ids.add(parsed.id)
  }

  return ids
}

type Away = {
  readonly machine: Machine.Info
  readonly sessions: ReadonlyArray<Session.Info>
  readonly end?: Session.Info | undefined
}

const make = Effect.gen(function* () {
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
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

  const view = (name: string, rows: ReadonlyArray<Session.Info>) =>
    Effect.flatMap(Address.localized(sessionStore, name, Schema.Array(Session.Info), rows), (localized) =>
      machines.viewSessions(Machine.Name.make(name), localized),
    )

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

  const edgesTo = (method: "remote.link" | "remote.unlink") => (machine: string, edges: ReadonlyArray<Session.Edge>) =>
    machines.ask(machine, method, (link) => (method === "remote.link" ? link.link(edges) : link.unlink(edges)))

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
      members?: ReadonlyArray<string>,
    ) {
      if (Predicate.isTagged(scope, "Remote"))
        return scope.project === "" && scope.session === undefined
          ? { sessions: [], machines: yield* machines.states, ends: [] }
          : { sessions: [], machines: [], ends: [] }

      const caller = Predicate.isTagged(scope, "Project")
        ? { projectId: scope.id, ...(scope.session !== undefined && { sessionId: scope.session }) }
        : undefined

      const each = yield* Effect.forEach(
        yield* machines.states,
        (info): Effect.Effect<Away> => {
          if (caller === undefined) return Effect.succeed({ machine: info, sessions: [] })
          const wanted = members === undefined ? undefined : bareMembers(members, info.name)

          if (wanted !== undefined && wanted.size === 0) return Effect.succeed({ machine: info, sessions: [] })

          return Effect.gen(function* () {
            const rows: Array<Session.Info> = []
            const found = new Set<string>()
            let cursor = page?.cursor
            let first = true

            while (true) {
              const asked = first ? nativeCursor(cursor, info.name) : cursor

              first = false

              const got = yield* machines.ask(info.name, "session.list", (link) =>
                link.sessions(
                  {
                    stopped,
                    limit: wanted === undefined ? (page?.limit ?? MAX_LIMIT) : MAX_LIMIT,
                    cursor: asked,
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
                ? Effect.succeed({ machine: info, sessions: [] })
                : Effect.map(view(info.name, got.value.rows), (sessions) => ({
                    machine: info,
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
        machines: yield* machines.states,
        ends: each.flatMap((e) => (e.end === undefined ? [] : [e.end])),
      }
    }),

    liveSessions: Effect.fn("Remote.liveSessions")(function* (machine: string, project: string) {
      const found: Array<Session.Info> = []
      let cursor: string | undefined

      do {
        const asked = cursor

        const page = yield* machines
          .ask(machine, "session.list", (link) =>
            link.sessions({ limit: MAX_LIMIT, cursor: asked }, { projectId: project }),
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
      input: Session.RunInput,
      from: { readonly project: string; readonly session: string },
    ) {
      const refused = refusedOnAnotherMachine(input)

      if (refused.length > 0) return yield* new MachineFailed({ message: refused.join("; ") })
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
          : yield* machines.ensure(machine, runtime, new Map(), true)

      const ran = yield* machines.ask(machine, "remote.run", (link) =>
        link.run(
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
            requestId: input.requestId ?? randomId(),
          },
          { projectId: from.project, sessionId: from.session },
        ),
      )

      return {
        sessionId: address(machine, ran.sessionId),
        machine: Machine.Name.make(machine),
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
