import { withHeaders } from "@vibest/client/client"
import type { PipeClient } from "@vibest/client/pipe"
import { Bus } from "@vibest/core/bus"
import { callerKind } from "@vibest/core/caller"
import { Dispatch } from "@vibest/core/dispatch/dispatch"
import { RemotePort } from "@vibest/core/dispatch/remote-port"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Identity } from "@vibest/core/identity"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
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
import type { RemoteEdge } from "@vibest/protocol/groups/remote"
import type { RemoteSessionSync, RunPayload } from "@vibest/protocol/payloads"
import { PROJECT_HEADER, REMOTE_BY_USER, remoteHeaders } from "@vibest/protocol/protocol"
import type { SessionInfo } from "@vibest/protocol/schemas"
import type { AgentFrom } from "@vibest/schema/event"
import { Layout } from "@vibest/schema/layout"
import { type ListedMachine, MachineFailed, PROMPT_MAX, PromptTooLarge } from "@vibest/schema/machine"
import { MAX_LIMIT } from "@vibest/schema/page"
import { ProjectCloneFailed } from "@vibest/schema/project"
import type { SessionStart } from "@vibest/schema/session-event"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Cause,
  Context,
  Data,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Result,
  Stream,
} from "effect"
import { Digest } from "effect/crypto"

import { MachineRejected, unrejected } from "./line.ts"
import { Machines } from "./machines.ts"

export * as Remote from "./remote.ts"

export type At = {
  readonly machine: string
  readonly id: string
}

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

type HeldMessage = {
  readonly content: string
  readonly request: string
  readonly from?: AgentFrom | undefined
}

type Forwarded<A, E> = (client: PipeClient, at: At) => Effect.Effect<A, E>

const refusedOnAnotherMachine = (input: RunPayload) =>
  [
    input.env !== undefined ? "--env is not sent to another machine" : undefined,
    input.worktree !== undefined
      ? "--worktree does not go with --machine: the directory is on this machine"
      : undefined,
    input.split !== undefined ? "--split does not go with --machine: its pane is on this machine" : undefined,
    input.runtimeSession !== undefined ? "--session is not sent to another machine" : undefined,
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
  const bus = yield* Bus.Service
  const digest = yield* Digest.Digest
  const scope = yield* Effect.scope
  const inboxStore = yield* InboxStore.Service
  const inbox = yield* Inbox.Service

  const provided = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Git.Service>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(Git.Service, git),
    )

  const view = <R extends SessionInfo>(name: string, rows: ReadonlyArray<R>) => machines.viewSessions(name, rows)

  const call = <A, E>(
    machine: string,
    project: string,
    by: string,
    op: string,
    f: (client: PipeClient) => Effect.Effect<A, E>,
  ) => machines.ask(machine, op, f, { project, by })

  const relay = Effect.fn("Remote.relay")(<A, E>(at: At, project: string, by: string, op: string, f: Forwarded<A, E>) =>
    call(at.machine, project, by, op, (client) => f(client, at)),
  )

  const deliver = <A, E>(
    machine: string,
    project: string,
    by: string,
    op: string,
    f: (client: PipeClient) => Effect.Effect<A, E>,
  ) => machines.answer(machine, op, f, { project, by })

  const failed = <E>(e: E | MachineRejected): E | MachineFailed =>
    e instanceof MachineRejected ? new MachineFailed({ message: e.message }) : e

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
      const files = extra.archived === true ? [] : yield* filesOf(row.projectId, id)

      const links =
        extra.archived === true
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
        start: row.start,
        prompt: row.prompt ?? "",
        ...(files.length > 0 && { files }),
        ...(links.length > 0 && { links }),
        ...(extra.handoff !== undefined && { handoff: extra.handoff }),
        ...(extra.archived === true && { archived: true }),
      }

      return yield* deliver(machine, row.projectId, row.parentId ?? REMOTE_BY_USER, "remote.sessionSync", (client) =>
        client["server.remote"]["remote.sessionSync"]({ payload }),
      ).pipe(
        Effect.catchTags({
          Forbidden: (e) => Effect.fail(new MachineFailed({ message: e.message })),
          NoSuchSession: (e) => Effect.fail(new MachineFailed({ message: e.message })),
        }),
      )
    })

  const refuse = (machine: string, id: string, reason: string) =>
    Effect.gen(function* () {
      const session = yield* sessionStore.getSession(id)
      const rows = [...(yield* inboxStore.unsentDelegation(id)), ...(yield* inboxStore.pendingInbox(id))]

      if (session !== undefined && rows.length > 0)
        yield* inbox.undelivered(session, rows, `${machine} refused it: ${reason}`)
    })

  const sending = yield* KeyedMutex.make<string>()
  const synced = new Set<string>()
  const failedOn = new Map<string, Map<string, string>>()

  const markFailed = (machine: string, id: string, reason: string) =>
    failedOn.set(machine, (failedOn.get(machine) ?? new Map<string, string>()).set(id, reason))

  const confirmed = (machine: string, id: string, choice: NonNullable<RemotePort.SyncAnswer["choice"]>) =>
    Effect.gen(function* () {
      const row = yield* sessionStore.getSession(id)

      if (
        row === undefined ||
        row.choice.machine !== machine ||
        (row.choice.harness === choice.harness &&
          row.choice.provider === (choice.provider ?? null) &&
          row.choice.model === (choice.model ?? null))
      )
        return

      yield* sessionStore.switchCarrier(
        id,
        {
          harness: choice.harness,
          ...(choice.provider !== undefined && { provider: choice.provider }),
          ...(choice.model !== undefined && { model: choice.model }),
          runtime: row.choice.runtime,
          machine,
          by: { type: "vibest" },
        },
        undefined,
        `runs on ${machine}`,
      )
    })

  const settle = (machine: string, id: string, answer: RemotePort.SyncAnswer) =>
    answer.archived === true
      ? Effect.andThen(dropHeldTo(machine, id, `${id} was archived`), sessionStore.archive(id))
      : answer.refused !== undefined
        ? refuse(machine, id, answer.refused)
        : answer.choice === undefined
          ? Effect.void
          : confirmed(machine, id, answer.choice)

  const push = (machine: string, id: string, extra?: RemotePort.SyncExtra) =>
    sending.withLock(machine)(
      (extra?.archived === true ? dropHeldTo(machine, id, `${id} was archived`) : Effect.void).pipe(
        Effect.andThen(pushNow(machine, id, extra).pipe(Effect.mapError(failed))),
        Effect.tap((answer) =>
          extra?.handoff === undefined && extra?.archived !== true ? settle(machine, id, answer) : Effect.void,
        ),
      ),
    )

  const reconcile = (machine: string) =>
    sending.withLock(machine)(
      Effect.gen(function* () {
        failedOn.delete(machine)
        const ids = yield* sessionStore.awayOn(machine)

        for (const id of ids) {
          const row = yield* sessionStore.away(id)

          if (row === undefined || row.refused) continue

          yield* pushNow(machine, id).pipe(
            Effect.flatMap((answer) => settle(machine, id, answer)),
            Effect.catchTags({
              MachineFailed: (e) =>
                Effect.logWarning(`${machine} refused session ${id}: ${e.message}`).pipe(
                  Effect.andThen(refuse(machine, id, e.message)),
                ),
              MachineRejected: (e) =>
                e.defect
                  ? Effect.sync(() => markFailed(machine, id, e.message)).pipe(
                      Effect.andThen(
                        Effect.logWarning(
                          `${machine} did not take session ${id}; it stays waiting and is sent again on the next connection: ${e.message}`,
                        ),
                      ),
                    )
                  : Effect.logWarning(`${machine} refused session ${id}: ${e.message}`).pipe(
                      Effect.andThen(refuse(machine, id, e.message)),
                    ),
            }),
          )
        }

        yield* machines
          .answer(machine, "remote.sessionReconcile", (client) =>
            client["server.remote"]["remote.sessionReconcile"]({ payload: { sessions: ids } }),
          )
          .pipe(
            Effect.catchTag("MachineRejected", (e) =>
              Effect.logWarning(`${machine} did not reconcile the sessions it holds for this vibestd: ${e.message}`),
            ),
          )
        yield* sendHeld(machine)
        synced.add(machine)
      }),
    )

  const wake = (machine: string | undefined): Effect.Effect<void> =>
    machine === undefined
      ? Effect.void
      : Effect.asVoid(
          Effect.forkIn(
            sending.withLock(machine)(Effect.suspend(() => (synced.has(machine) ? sendHeld(machine) : Effect.void))),
            scope,
          ),
        )

  const tellSender = (from: AgentFrom | null | undefined, message: string, request?: string) =>
    Effect.gen(function* () {
      if (from === null || from === undefined) {
        yield* Effect.logWarning(`${message} (sent by the user)`)

        return undefined
      }

      if (from.machine === undefined) {
        yield* inboxStore.insertNoticeTo(from.session, message)

        return undefined
      }

      const machine = yield* remoteStore.machineNamed(from.machine)

      if (machine === undefined) {
        yield* Effect.logWarning(`${message} (sent by ${from.session} on ${from.machine}, which is not known here)`)

        return undefined
      }

      yield* remoteStore.holdSend({ remoteId: machine.remoteId, recipient: from.session, content: message, request })

      return machine.name
    })

  const dropOne = (remoteId: string, held: { readonly id: string; readonly from: AgentFrom | null }, message: string) =>
    bus
      .transaction(tellSender(held.from, message).pipe(Effect.tap(() => remoteStore.ackOutbox(remoteId, [held.id]))))
      .pipe(Effect.orDie, Effect.flatMap(wake))

  const noticeId = (id: string) =>
    digest.digestHex(Digest.sha256, new TextEncoder().encode(`notice ${id}`)).pipe(
      Effect.orDie,
      Effect.map(
        (hex) =>
          `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((Number.parseInt(hex[16]!, 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`,
      ),
    )

  const notDelivered = (recipient: string, machine: string, reason: string, content: string) =>
    `A message to ${recipient} on ${machine} was not delivered: ${reason}\n\n${content}`

  const dropHeldTo = (machine: string, recipient: string | undefined, reason: string) =>
    Effect.gen(function* () {
      const row = yield* remoteStore.machineNamed(machine)

      if (row === undefined) return []

      const held = (yield* remoteStore.heldFor(row.remoteId)).filter(
        (one) => recipient === undefined || one.recipient === recipient,
      )

      for (const one of held)
        yield* dropOne(row.remoteId, one, notDelivered(one.recipient, machine, reason, one.content))

      return held
    })

  const sendHeld = (machine: string): Effect.Effect<void> =>
    Effect.gen(function* () {
      const row = yield* remoteStore.machineNamed(machine)

      if (row === undefined) return
      const later = new Set<string>()

      for (const held of yield* remoteStore.heldFor(row.remoteId)) {
        if (later.has(held.recipient) || failedOn.get(machine)?.has(held.recipient)) continue
        const session = yield* sessionStore.getSession(held.recipient)

        const sent = yield* Effect.result(
          deliver(machine, session?.projectId ?? "", REMOTE_BY_USER, "session.send", (client) =>
            client["server.session"]["session.send"]({
              params: { id: held.recipient },
              payload: { message: held.content, request: held.id, ...(held.from !== null && { from: held.from }) },
            }),
          ),
        )

        if (Result.isSuccess(sent)) {
          yield* remoteStore.ackOutbox(row.remoteId, [held.id])
          continue
        }

        const err = sent.failure

        if (Predicate.isTagged(err, "MachineUnavailable") || Predicate.isTagged(err, "MachineIncompatible")) return

        if (
          Predicate.isTagged(err, "NoSuchSession") ||
          Predicate.isTagged(err, "Forbidden") ||
          (Predicate.isTagged(err, "MachineRejected") && !err.defect)
        ) {
          yield* Effect.logWarning(`${machine}: dropped a held send for ${held.recipient}: ${err.message}`)
          yield* dropOne(row.remoteId, held, notDelivered(held.recipient, machine, err.message, held.content))
          continue
        }

        if (Predicate.isTagged(err, "MachineRejected")) {
          yield* Effect.logWarning(
            `${machine}: a held send for ${held.recipient} is sent again on the next connection: ${err.message}`,
          )
          markFailed(machine, held.recipient, err.message)
          continue
        }

        yield* Effect.logWarning(`${machine}: a held send for ${held.recipient} is tried again later: ${err.message}`)
        later.add(held.recipient)
      }
    })

  const holdNow = (at: At, remoteId: string, message: HeldMessage, reason: string) =>
    Effect.as(remoteStore.holdSend({ remoteId, recipient: at.id, ...message }), {
      id: at.id,
      machine: at.machine,
      notes: [{ message: `held for ${at.machine}: ${reason}; it is sent once ${at.machine} takes it` }],
    })

  const place = Effect.fn("Remote.place")(function* (
    machine: string,
    input: RunPayload,
    from: { readonly project: string; readonly root: string; readonly session: string },
    links: Links,
  ) {
    const machineRow = yield* machines.known(machine)
    const start = { ...(yield* pin(from.project)), ...(input.project !== undefined && { project: input.project }) }
    const runtime = input.runtime ?? callerKind(yield* runtimes.callers, input.callerEnv)
    const viewer = runtime === undefined ? undefined : (yield* runtimes.all).find((r) => r.id === runtime)

    const ready =
      viewer?.locate === undefined || runtime === undefined
        ? undefined
        : yield* machines.ensure(machine, runtime, new Map(), true)

    const id = yield* dispatch.runAway({
      machine,
      remote: machineRow.remoteId,
      start,
      projectId: from.project,
      root: from.root,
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

  const send = Effect.fn("Remote.send")((at: At, project: string, by: string, message: HeldMessage) =>
    sending.withLock(at.machine)(
      Effect.gen(function* () {
        const machine = yield* machines.known(at.machine)

        if (!synced.has(at.machine)) {
          const reason = yield* machines
            .link(at.machine)
            .pipe(Effect.match({ onFailure: (e) => e.message, onSuccess: () => `${at.machine} is reconnecting` }))

          return yield* holdNow(at, machine.remoteId, message, reason)
        }

        const failed = failedOn.get(at.machine)?.get(at.id)

        if (failed !== undefined)
          return yield* holdNow(at, machine.remoteId, message, `${at.id} waits for the next connection: ${failed}`)

        yield* sendHeld(at.machine)

        if ((yield* remoteStore.heldFor(machine.remoteId)).some((held) => held.recipient === at.id))
          return yield* holdNow(at, machine.remoteId, message, `an earlier message to ${at.id} is still held`)

        return yield* deliver(at.machine, project, by, "session.send", (client) =>
          client["server.session"]["session.send"]({
            params: { id: at.id },
            payload: {
              message: message.content,
              request: message.request,
              ...(message.from !== undefined && { from: message.from }),
            },
          }),
        ).pipe(
          Effect.map((sent) => ({ ...sent, machine: at.machine })),
          Effect.catchTags({
            MachineUnavailable: (e) => holdNow(at, machine.remoteId, message, e.message),
            MachineIncompatible: (e) => holdNow(at, machine.remoteId, message, e.message),
          }),
        )
      }),
    ),
  )

  const relayItem = Effect.fn("Remote.relayItem")(function* (item: RemotePort.Relayed) {
    const machine = yield* remoteStore.machineWithRemote(item.remote)

    if (machine === undefined) {
      yield* Effect.logWarning(`dropped a message for ${item.session} on unknown remote ${item.remote}`)

      return true
    }

    const project = (yield* sessionStore.getSession(item.session))?.projectId ?? ""

    const sent = yield* Effect.result(
      send({ machine: machine.name, id: item.session }, project, REMOTE_BY_USER, {
        content: item.content,
        request: item.id,
        from: item.from,
      }),
    )

    if (Result.isSuccess(sent)) return true
    const err = sent.failure

    if (
      Predicate.isTagged(err, "NoSuchSession") ||
      Predicate.isTagged(err, "Forbidden") ||
      Predicate.isTagged(err, "UnknownMachine") ||
      (Predicate.isTagged(err, "MachineRejected") && !err.defect)
    ) {
      yield* Effect.logWarning(`${machine.name}: dropped a relayed message for ${item.session}: ${err.message}`)
      yield* tellSender(
        item.from,
        notDelivered(item.session, machine.name, err.message, item.content),
        yield* noticeId(item.id),
      ).pipe(Effect.flatMap(wake))

      return true
    }

    yield* Effect.logWarning(
      `${machine.name}: a relayed message for ${item.session} is tried again later: ${err.message}`,
    )

    return false
  })

  yield* remotePort.bind({ push, relay: relayItem })

  const watching = yield* machines.watchStates

  yield* Stream.concat(Stream.fromIterable(watching.initial), watching.changes).pipe(
    Stream.runForEach((change) => {
      const name = "machine" in change ? change.machine.name : change.name
      synced.delete(name)

      return "link" in change && change.link !== undefined
        ? reconcile(name).pipe(
            Effect.catchCause((cause) => Effect.logWarning(`sync with ${name}: ${Cause.pretty(cause)}`)),
          )
        : Effect.void
    }),
    Effect.forkScoped,
  )

  const edgesTo = (method: "remote.link" | "remote.unlink") => (machine: string, edges: ReadonlyArray<RemoteEdge>) =>
    machines.ask(machine, method, (client) => client["server.remote"][method]({ payload: { edges } }))

  return {
    relay,

    forward: Effect.fn("Remote.forward")(
      <A extends { readonly id: string; readonly machine?: string | undefined } | null, E>(
        at: At,
        project: string,
        by: string,
        op: string,
        f: Forwarded<A, E>,
      ) =>
        Effect.map(relay(at, project, by, op, f), (row): A => (row === null ? row : { ...row, machine: at.machine })),
    ),

    send: (at: At, project: string, by: string, message: HeldMessage) =>
      send(at, project, by, message).pipe(Effect.mapError(unrejected)),

    remove: Effect.fn("Remote.remove")((name: string) =>
      sending.withLock(name)(
        Effect.gen(function* () {
          failedOn.delete(name)
          const held = yield* dropHeldTo(name, undefined, `${name} was removed`)
          const removed = yield* machines.remove(name)

          const dropped = [...Map.groupBy(held, (row) => row.recipient)].map(([recipient, rows]) => ({
            message: `dropped ${rows.length} held message${rows.length === 1 ? "" : "s"} to ${recipient}`,
          }))

          return { notes: [...dropped, ...removed.notes] }
        }),
      ),
    ),

    link: Effect.fn("Remote.link")(edgesTo("remote.link")),

    unlink: Effect.fn("Remote.unlink")(edgesTo("remote.unlink")),

    harnesses: Effect.fn("Remote.harnesses")((machine: string) =>
      machines.ask(machine, "harness.list", (client) => client["server.harness"]["harness.list"]({ query: {} })),
    ),

    harness: Effect.fn("Remote.harness")((machine: string, harnessID: string) =>
      machines.ask(machine, "harness.get", (client) =>
        client["server.harness"]["harness.get"]({ params: { harnessID }, query: {} }),
      ),
    ),

    harnessModels: Effect.fn("Remote.harnessModels")(
      (machine: string, harnessID: string, provider: string | undefined) =>
        machines.ask(machine, "harness.models", (client) =>
          client["server.harness"]["harness.models"]({
            params: { harnessID },
            query: provider === undefined ? {} : { provider },
          }),
        ),
    ),

    clone: (machine: string | undefined, input: { readonly url: string; readonly directory?: string | undefined }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          if (machine !== undefined) {
            const link = yield* machines.usable(machine, "project.clone")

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

    agents: Effect.fn("Remote.agents")((machine: string) =>
      machines.ask(machine, "agent.list", (client) => client["server.agent"]["agent.list"]({ headers: {}, query: {} })),
    ),
    worktrees: Effect.fn("Remote.worktrees")((machine: string, project: string | undefined) =>
      machines.ask(machine, "worktree.list", (client) =>
        client["server.worktree"]["worktree.list"]({
          query: {},
          headers: project === undefined ? {} : { [PROJECT_HEADER]: project },
        }),
      ),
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
              NoSuchIssue: Effect.die,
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

    get: Effect.fn("Remote.get")((at: At, project: string, by: string) =>
      relay(at, project, by, "session.get", (c, { id }) => c["server.session"]["session.get"]({ params: { id } })).pipe(
        Effect.flatMap((row) => Effect.map(view(at.machine, [row]), (rows) => rows[0]!)),
      ),
    ),

    peek: Effect.fn("Remote.peek")(function* (
      at: At,
      project: string,
      by: string,
      p: { readonly lines?: number | undefined },
    ) {
      const { text } = yield* relay(at, project, by, "session.peek", (c, { id }) =>
        c["server.session"]["session.peek"]({
          params: { id },
          query: p.lines !== undefined ? { lines: p.lines } : {},
        }),
      )

      const row = yield* relay(at, project, by, "session.get", (c, { id }) =>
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

    push,

    run: Effect.fn("Remote.run")(function* (
      machine: string,
      input: RunPayload,
      from: { readonly project: string; readonly root: string; readonly session: string },
      links: Links,
    ) {
      const refused = refusedOnAnotherMachine(input)

      if (refused.length > 0) return yield* new MachineFailed({ message: refused.join("; ") })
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
    Bus.node,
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
    PlatformNode.digest,
    pluginLoaderNode,
  ],
})
