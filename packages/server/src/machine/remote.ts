import { withHeaders } from "@vibest/client/client"
import type { PipeClient } from "@vibest/client/pipe"
import { callerKind } from "@vibest/core/caller"
import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { RemotePort } from "@vibest/core/dispatch/remote-port"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Identity } from "@vibest/core/identity"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore, transferKey } from "@vibest/core/inbox/store"
import { PluginLoader, pluginLoaderNode } from "@vibest/core/plugin/sources"
import { cloneDestination } from "@vibest/core/project/clone"
import { listProjectRepositories } from "@vibest/core/project/create"
import { locateProject, resolveProject } from "@vibest/core/project/identity"
import { RepositoryUrl, repositoryIdentity } from "@vibest/core/project/repository-url"
import { ProjectStore } from "@vibest/core/project/store"
import type { RemoteScope } from "@vibest/core/remote/sql"
import { RemoteStore } from "@vibest/core/remote/store"
import { Runtimes } from "@vibest/core/runtime/registry"
import { defaultSessionName } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import type { RemoteSessionSync, RunPayload } from "@vibest/protocol/payloads"
import { REMOTE_BY_USER, remoteHeaders } from "@vibest/protocol/protocol"
import type { SessionInfo } from "@vibest/protocol/schemas"
import { Layout } from "@vibest/schema/layout"
import {
  type ListedMachine,
  MachineFailed,
  MachineIncompatible,
  PROMPT_MAX,
  PromptTooLarge,
} from "@vibest/schema/machine"
import { ProjectCloneFailed } from "@vibest/schema/project"
import type { Handback, SessionStart } from "@vibest/schema/session-event"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Context, Data, Effect, FileSystem, Layer, Path, Predicate, Result, Stream } from "effect"

import { Machines } from "./machines.ts"

export * as Remote from "./remote.ts"

export type At = {
  readonly machine: string
  readonly id: string
}

export type ListScope =
  | { readonly _tag: "All" }
  | { readonly _tag: "Project"; readonly id: string }
  | { readonly _tag: "Nothing" }
  | ({ readonly _tag: "Remote" } & RemoteScope)

export const ListScope = Data.taggedEnum<ListScope>()

type Forwarded<A, E> = (client: PipeClient, at: At) => Effect.Effect<A, E>

const REFUSED = [
  ["env", "--env"],
  ["share", "--share"],
  ["runtimeSession", "--session"],
] as const

type Away = { readonly machine: ListedMachine; readonly sessions: ReadonlyArray<SessionInfo> }

const make = Effect.gen(function* () {
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
  const remoteStore = yield* RemoteStore.Service
  const machines = yield* Machines.Service
  const self = yield* Identity.Service
  const git = yield* Git.Service
  const runtimes = yield* Runtimes.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const layout = yield* Layout
  const loader = yield* PluginLoader
  const dispatch = yield* Dispatch.Service
  const sshHosts = yield* RepositoryUrl.Service
  const remotePort = yield* RemotePort.Service
  const inboxStore = yield* InboxStore.Service
  const inbox = yield* Inbox.Service

  const provided = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Git.Service>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(Git.Service, git),
    )

  const view = <R extends SessionInfo>(name: string, rows: ReadonlyArray<R>) => machines.viewSessions(name, rows)

  const call = <A, E>(machine: string, project: string, by: string, f: (client: PipeClient) => Effect.Effect<A, E>) =>
    Effect.flatMap(machines.link(machine), (link) =>
      link.call(withHeaders(f(link.client), remoteHeaders(self.id, project, by))),
    )

  const relay = Effect.fn("Remote.relay")(<A, E>(at: At, project: string, by: string, f: Forwarded<A, E>) =>
    call(at.machine, project, by, (client) => f(client, at)),
  )

  const pin = Effect.fn("Remote.pin")(
    function* (directory: string) {
      const folders = yield* listProjectRepositories(directory).pipe(
        provided,
        Effect.mapError((e) => new MachineFailed({ message: `cannot read ${directory}: ${e.message}` })),
      )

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
            : folders === undefined
              ? yield* pinned(directory, yield* git.remoteUrl(directory))
              : yield* new MachineFailed({ message: "the project has no repository another machine can run in" })

      return sent satisfies SessionStart
    },
    Effect.provideService(RepositoryUrl.Service, sshHosts),
  )

  const filesOf = (projectId: string, id: string) =>
    Effect.gen(function* () {
      const folder = path.join(layout.sessionFolder(projectId, id), "files")
      const names = yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))

      return yield* Effect.forEach(names, (name) =>
        Effect.map(fs.readFile(path.join(folder, name)), (content) => ({ name, content })),
      ).pipe(Effect.orElseSucceed(() => []))
    })

  const pushNow = (machine: string, id: string, extra: RemotePort.SyncExtra = {}) =>
    Effect.gen(function* () {
      const row = yield* sessionStore.away(id)

      if (row === undefined) return yield* new MachineFailed({ message: `no session ${id}` })
      const ending = extra.archived === true || extra.retired === true || extra.release === true
      const files = ending ? [] : yield* filesOf(row.projectId, id)
      const travelling = ending || extra.handoff !== undefined ? [] : yield* sessionStore.travelling(id)

      const links = ending
        ? []
        : (yield* sessionStore.linksFrom(id)).map((link) => ({
            session: link.session,
            remote: link.remote === "" ? self.id : link.remote,
          }))

      const payload: RemoteSessionSync = {
        session: id,
        agent: row.agent,
        name: row.name,
        ...(row.harness !== "" && { harness: row.harness }),
        ...(row.provider !== null && { provider: row.provider }),
        ...(row.model !== null && { model: row.model }),
        ...(row.runtime !== "" && { runtime: row.runtime }),
        start: extra.start ?? row.start,
        inputs: travelling.map((input) => ({ key: transferKey(self.id, id, input), content: input.content })),
        ...(files.length > 0 && { files }),
        ...(links.length > 0 && { links }),
        ...(extra.handoff !== undefined && { handoff: extra.handoff }),
        ...(extra.wait === true && { wait: true }),
        ...(extra.release === true && { release: true }),
        ...(extra.acked !== undefined && { acked: extra.acked }),
        ...(extra.retired === true && { retired: true }),
        ...(extra.archived === true && { archived: true }),
      }

      const answer = yield* call(machine, row.projectId, row.parentId ?? REMOTE_BY_USER, (client) =>
        client["server.remote"]["remote.sessionSync"]({ payload }),
      ).pipe(
        Effect.catchTags({
          Forbidden: (e) => Effect.fail(new MachineFailed({ message: e.message })),
          NoSuchSession: (e) => Effect.fail(new MachineFailed({ message: e.message })),
        }),
      )

      return { answer, sent: travelling.map((input) => input.id) }
    })

  const refuse = (machine: string, id: string, reason: string) =>
    Effect.gen(function* () {
      const session = yield* sessionStore.getSession(id)
      const rows = [...(yield* inboxStore.unsentDelegation(id)), ...(yield* inboxStore.pendingInbox(id))]

      if (session !== undefined && rows.length > 0)
        yield* inbox.undelivered(session, rows, `${machine} refused it: ${reason}`)
    })

  const sending = yield* KeyedMutex.make<string>()

  const takeBack = (machine: string, id: string, handback: Handback | undefined): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (handback === undefined) return
      yield* inboxStore.carry(id, handback.executions)
      yield* inboxStore.receiveInputs(id, self.id, handback.inputs)

      if (handback.inputs.length === 0) return

      const acked = yield* Effect.result(
        pushNow(machine, id, { release: true, acked: handback.inputs.map((input) => input.key) }),
      )

      if (Result.isSuccess(acked)) yield* takeBack(machine, id, acked.success.answer.handback)
    })

  const settle = (
    machine: string,
    id: string,
    { answer, sent }: { readonly answer: RemotePort.SyncAnswer; readonly sent: ReadonlyArray<number> },
  ) =>
    answer.archived === true
      ? sessionStore.archive(id)
      : Effect.andThen(
          takeBack(machine, id, answer.handback),
          answer.refused === undefined ? inboxStore.handOver(id, sent, `handed to ${machine}`) : Effect.void,
        )

  const forward = (from: string, id: string, handback: Handback | undefined): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (handback === undefined || handback.inputs.length === 0) return
      const now = yield* sessionStore.getSession(id)

      if (now !== undefined && now.endedAt === null && now.choice.machine !== "" && now.choice.machine !== from)
        yield* push(now.choice.machine, id).pipe(Effect.ignore)
    })

  const push = (machine: string, id: string, extra: RemotePort.SyncExtra = {}) =>
    Effect.gen(function* () {
      const pushed = yield* sending.withLock(machine)(
        Effect.tap(pushNow(machine, id, extra), (p) => settle(machine, id, p)),
      )

      yield* forward(machine, id, pushed.answer.handback)

      return pushed.answer
    })

  const reconcile = (machine: string) =>
    Effect.flatMap(
      sending.withLock(machine)(
        Effect.gen(function* () {
          const ids = yield* sessionStore.awayOn(machine)

          for (const id of ids) {
            const row = yield* sessionStore.away(id)

            if (row === undefined || row.refused) continue
            const pushed = yield* pushNow(machine, id)
            yield* settle(machine, id, pushed)

            if (pushed.answer.refused !== undefined) yield* refuse(machine, id, pushed.answer.refused)
          }

          const link = yield* machines.link(machine)

          const { retired } = yield* link.call(
            withHeaders(
              link.client["server.remote"]["remote.sessionReconcile"]({ payload: { sessions: ids } }),
              remoteHeaders(self.id),
            ),
          )

          for (const { session: id, handback, kept } of retired) {
            yield* takeBack(machine, id, handback)
            const row = yield* sessionStore.getSession(id)

            if (kept === undefined && row !== undefined && row.endedAt !== null && row.choice.machine === machine)
              yield* pushNow(machine, id, { archived: true })
          }

          return retired
        }),
      ),
      (retired) => Effect.forEach(retired, (r) => forward(machine, r.session, r.handback), { discard: true }),
    )

  const place = Effect.fn("Remote.place")(function* (
    machine: string,
    input: RunPayload,
    from: { readonly project: string; readonly session: string },
    links: {
      readonly from: ReadonlyArray<string>
      readonly to: ReadonlyArray<string>
      readonly with: ReadonlyArray<string>
    },
  ) {
    yield* machines.link(machine)

    const directory =
      (yield* projectStore.projectDirectory(from.project)) ?? (yield* projectStore.projectRemote(from.project))[0]?.path

    if (directory === undefined)
      return yield* new MachineFailed({ message: "the project has no directory another machine can run from" })
    const start = { ...(yield* pin(directory)), ...(input.project !== undefined && { project: input.project }) }
    const runtime = input.runtime ?? callerKind(yield* runtimes.callers, input.callerEnv)
    const viewer = runtime === undefined ? undefined : (yield* runtimes.all).find((r) => r.id === runtime)

    const ready =
      viewer?.locate === undefined || runtime === undefined
        ? undefined
        : yield* machines.ensure(machine, runtime, new Map(), true)

    const machineRow = yield* remoteStore.machineNamed(machine)

    if (machineRow === undefined)
      return yield* new MachineFailed({ message: `${machine} was removed while the session was being placed` })

    const id = yield* dispatch.runAway({
      machine,
      remote: machineRow.remoteId,
      start,
      projectId: from.project,
      name: input.name ?? defaultSessionName(input.prompt),
      prompt: input.prompt,
      agent: input.agent,
      harness: input.harness,
      provider: input.provider,
      model: input.model,
      runtime: runtime ?? "",
      parentSessionId: from.session,
      request: input.request,
      files: input.files,
      ...links,
      issue: input.issue,
    })

    return { id, ready }
  })

  yield* remotePort.bind({ push, pin })

  const watching = yield* machines.watchStates

  yield* Stream.concat(Stream.fromIterable(watching.initial), watching.changes).pipe(
    Stream.runForEach((change) =>
      "link" in change && change.link !== undefined
        ? reconcile(change.machine.name).pipe(
            Effect.catchCause((cause) => Effect.logWarning(`sync with ${change.machine.name}: ${Cause.pretty(cause)}`)),
          )
        : Effect.void,
    ),
    Effect.forkScoped,
  )

  return {
    relay,

    forward: Effect.fn("Remote.forward")(
      <A extends { readonly id: string; readonly machine?: string | undefined } | null, E>(
        at: At,
        project: string,
        by: string,
        f: Forwarded<A, E>,
      ) => Effect.map(relay(at, project, by, f), (row): A => (row === null ? row : { ...row, machine: at.machine })),
    ),

    link: Effect.fn("Remote.link")(
      (
        machine: string,
        edges: ReadonlyArray<{ readonly from: string; readonly to: string; readonly remote?: string | undefined }>,
      ) =>
        Effect.flatMap(machines.link(machine), (link) =>
          link.call(
            withHeaders(link.client["server.remote"]["remote.link"]({ payload: { edges } }), remoteHeaders(self.id)),
          ),
        ),
    ),

    unlink: Effect.fn("Remote.unlink")(
      (
        machine: string,
        edges: ReadonlyArray<{ readonly from: string; readonly to: string; readonly remote?: string | undefined }>,
      ) =>
        Effect.flatMap(machines.link(machine), (link) =>
          link.call(
            withHeaders(link.client["server.remote"]["remote.unlink"]({ payload: { edges } }), remoteHeaders(self.id)),
          ),
        ),
    ),

    harnesses: Effect.fn("Remote.harnesses")((machine: string, provider: string | undefined) =>
      Effect.flatMap(machines.link(machine), (link) =>
        link.call(
          withHeaders(
            link.client["server.harness"]["harness.list"]({ query: provider === undefined ? {} : { provider } }),
            remoteHeaders(self.id),
          ),
        ),
      ),
    ),

    clone: (machine: string | undefined, input: { readonly url: string; readonly directory?: string | undefined }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          if (machine !== undefined) {
            const link = yield* machines.link(machine)

            if (link.capabilities.projectClone !== true)
              return yield* new MachineIncompatible({
                machine,
                message: `${machine} runs a vibest that does not clone projects; run vibest update on ${machine}`,
              })

            return link.stream(
              Stream.unwrap(
                withHeaders(
                  link.client["server.project"]["project.clone"]({
                    payload: { url: input.url, ...(input.directory !== undefined && { directory: input.directory }) },
                  }),
                  remoteHeaders(self.id),
                ),
              ),
            )
          }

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

    agents: Effect.fn("Remote.agents")(function* (machine: string) {
      const link = yield* machines.link(machine)

      if (link.capabilities.agents !== true)
        return yield* new MachineIncompatible({
          machine,
          message: `${machine} runs a vibest that does not list agents; run vibest update there`,
        })

      return yield* link.call(
        withHeaders(link.client["server.agent"]["agent.list"]({ query: {} }), remoteHeaders(self.id)),
      )
    }),
    worktrees: Effect.fn("Remote.worktrees")((machine: string, project: string | undefined) =>
      Effect.gen(function* () {
        const link = yield* machines.link(machine)

        if (link.capabilities.worktrees !== true)
          return yield* new MachineIncompatible({
            machine,
            message: `${machine} runs a vibest that does not list worktrees; run vibest update there`,
          })

        return yield* link.call(
          withHeaders(
            link.client["server.worktree"]["worktree.list"]({ query: project === undefined ? {} : { project } }),
            remoteHeaders(self.id),
          ),
        )
      }),
    ),

    list: Effect.fn("Remote.list")(function* (scope: ListScope, stopped: boolean | undefined) {
      if (Predicate.isTagged(scope, "Remote")) return { sessions: [], machines: [] }

      const each = yield* Effect.forEach(
        yield* machines.states,
        ({ info, link }): Effect.Effect<Away> =>
          link === undefined || !Predicate.isTagged(scope, "Project")
            ? Effect.succeed({ machine: info, sessions: [] })
            : link
                .call(
                  withHeaders(
                    link.client["server.session"]["session.list"]({
                      query: stopped === undefined ? {} : { stopped },
                    }),
                    remoteHeaders(self.id, scope.id, REMOTE_BY_USER),
                  ),
                )
                .pipe(
                  Effect.matchEffect({
                    onSuccess: (rows) =>
                      Effect.map(view(info.name, rows.sessions), (sessions) => ({ machine: info, sessions })),
                    onFailure: (e) =>
                      Effect.succeed({
                        machine: { ...info, state: "unreachable" as const, reason: e.message },
                        sessions: [],
                      }),
                  }),
                ),
        { concurrency: "unbounded" },
      )

      return { sessions: each.flatMap((e) => e.sessions), machines: each.map((e) => e.machine) }
    }),

    liveSessions: Effect.fn("Remote.liveSessions")(function* (machine: string, project: string) {
      const link = yield* machines.link(machine)

      return (yield* link
        .call(
          withHeaders(
            link.client["server.session"]["session.list"]({ query: {} }),
            remoteHeaders(self.id, project, REMOTE_BY_USER),
          ),
        )
        .pipe(Effect.catchTags({ NoSuchIssue: Effect.die, AmbiguousIssue: Effect.die }))).sessions
    }),

    get: Effect.fn("Remote.get")((at: At, project: string, by: string) =>
      relay(at, project, by, (c, { id }) => c["server.session"]["session.get"]({ params: { id } })).pipe(
        Effect.flatMap((row) => Effect.map(view(at.machine, [row]), (rows) => rows[0]!)),
      ),
    ),

    peek: Effect.fn("Remote.peek")(function* (
      at: At,
      project: string,
      by: string,
      p: { readonly lines?: number | undefined },
    ) {
      const { text } = yield* relay(at, project, by, (c, { id }) =>
        c["server.session"]["session.peek"]({
          params: { id },
          query: p.lines !== undefined ? { lines: p.lines } : {},
        }),
      )

      const row = yield* relay(at, project, by, (c, { id }) =>
        c["server.session"]["session.get"]({ params: { id } }),
      ).pipe(
        Effect.flatMap((row) => view(at.machine, [row])),
        Effect.map((rows) => rows[0]),
        Effect.orElseSucceed(() => undefined),
      )

      return {
        text,
        ...(row?.terminal !== null && row?.terminal !== undefined && { terminal: row.terminal }),
        ...(row?.view !== undefined && { view: row.view }),
      }
    }),

    pin,

    push,

    run: Effect.fn("Remote.run")(function* (
      machine: string,
      input: RunPayload,
      from: { readonly project: string; readonly session: string },
      links: {
        readonly from: ReadonlyArray<string>
        readonly to: ReadonlyArray<string>
        readonly with: ReadonlyArray<string>
      },
    ) {
      const refused = REFUSED.flatMap(([key, flag]) => (input[key] !== undefined ? [flag] : []))

      if (refused.length > 0)
        return yield* new MachineFailed({ message: `${refused.join(", ")} is not sent to another machine` })
      const bytes = new TextEncoder().encode(input.prompt).length

      if (bytes > PROMPT_MAX) return yield* new PromptTooLarge({ bytes })

      const retried =
        input.request === undefined ? undefined : yield* sessionStore.runByRequest(from.project, input.request)

      const now = retried === undefined ? undefined : yield* sessionStore.getSession(retried.id)

      if (retried !== undefined && now !== undefined) {
        const { choice } = now

        return {
          id: retried.id,
          ...(choice.machine !== "" && { machine: choice.machine }),
          harness: choice.harness,
          ...(choice.provider !== null && { provider: choice.provider }),
          ...(choice.model !== null && { model: choice.model }),
          decidedBy: retried.routing?.decidedBy ?? {},
          trace: retried.routing?.trace ?? [],
        }
      }

      const { id, ready } = yield* place(machine, input, from, links)
      const answer = yield* Effect.result(push(machine, id))

      if (Result.isSuccess(answer) && answer.success.refused !== undefined)
        yield* refuse(machine, id, answer.success.refused)

      const note = Result.isFailure(answer)
        ? `${machine} did not take it yet (${answer.failure.message}); vibest sends it when ${machine} is connected`
        : answer.success.refused !== undefined
          ? `${machine} refused it: ${answer.success.refused}`
          : undefined

      const choice = Result.isSuccess(answer) ? answer.success.choice : undefined

      return {
        id,
        machine,
        harness: choice?.harness ?? input.harness ?? "",
        ...((choice?.provider ?? input.provider) !== undefined && { provider: choice?.provider ?? input.provider }),
        ...((choice?.model ?? input.model) !== undefined && { model: choice?.model ?? input.model }),
        decidedBy: choice?.decidedBy ?? {},
        trace: choice?.trace ?? [],
        ...((ready?.note !== undefined || note !== undefined) && {
          notes: [
            ...(note === undefined ? [] : [{ message: note }]),
            ...(ready?.note === undefined ? [] : [{ message: ready.note }]),
          ],
        }),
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
    RemoteStore.node,
    Git.node,
    Machines.node,
    Runtimes.node,
    Identity.node,
    Dispatch.node,
    RemotePort.node,
    RepositoryUrl.node,
    InboxStore.node,
    Inbox.node,
    PlatformNode.fileSystem,
    PlatformNode.path,
    PlatformNode.layout,
    pluginLoaderNode,
  ],
})
