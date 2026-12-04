import { Bus } from "@vibest/core/bus"
import { archived } from "@vibest/core/database/rows"
import { Identity } from "@vibest/core/identity"
import { safeRepositoryDirectory, sameWorktreeBucket } from "@vibest/core/paths"
import { repositoryIdentity } from "@vibest/core/project/repository-url"
import type { OutboxRow } from "@vibest/core/remote/sql"
import { RemoteStore } from "@vibest/core/remote/store"
import { Session, START_TIMEOUT } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import type { RemoteSessionSync, RemoteSessionSyncSuccess } from "@vibest/protocol/payloads"
import {
  NoCommit,
  NoProject,
  OUTBOX_ITEM_MAX,
  type OutboxItem,
  PROMPT_MAX,
  PromptTooLarge,
} from "@vibest/schema/machine"
import { MachineEvent } from "@vibest/schema/machine-event"
import type { Routing } from "@vibest/schema/plugin"
import { ProcessEvent } from "@vibest/schema/process-event"
import { NoRuntime, NoSuchSession } from "@vibest/schema/session"
import type { SessionStart } from "@vibest/schema/session-event"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Option, Queue, Stream } from "effect"

export * as Inbound from "./inbound.ts"

export const OUTBOX_PAGE = 100

type Wanted = {
  readonly folder?: string | undefined
  readonly repository: string
  readonly identity?: string | undefined
  readonly commit: string
}

type Checkout = Effect.Success<RemoteStore.Interface["projectCheckouts"]>[number] & {
  readonly remote: string | undefined
}

type Paired = { readonly wanted: Wanted; readonly row: Checkout }

const wantedOf = (start: SessionStart): ReadonlyArray<Wanted> =>
  start.repositories ??
  (start.repository === undefined || start.commit === undefined
    ? []
    : [{ repository: start.repository, identity: start.identity, commit: start.commit }])

const repositoriesNamed = (wanted: ReadonlyArray<Wanted>) => wanted.map((w) => w.repository).join(", ")

const pinned = ({ wanted, row }: Paired) => ({
  name: wanted.folder ?? row.path.slice(row.path.lastIndexOf("/") + 1),
  path: row.path,
  commit: wanted.commit,
})

const outboxItem = (row: OutboxRow): OutboxItem => {
  const base = {
    id: row.id,
    session: row.sessionId,
    recipient: row.reportTo,
    kind: row.kind,
    ...(row.from !== null && { from: row.from }),
  }

  const { read } = new TextEncoder().encodeInto(row.content, new Uint8Array(OUTBOX_ITEM_MAX))

  return read === row.content.length
    ? { ...base, content: row.content }
    : { ...base, content: row.content.slice(0, read), cut: true }
}

const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const remoteStore = yield* RemoteStore.Service
  const bus = yield* Bus.Service
  const sessions = yield* Session.Service
  const self = yield* Identity.Service
  const git = yield* Git.Service

  const resolveLiveLocal = (ref: string) =>
    Effect.gen(function* () {
      const id = yield* sessionStore.resolveSession(ref)
      const row = yield* sessionStore.getSession(id)

      if (row === undefined) return yield* new NoSuchSession({ id, message: `no session ${id}` })

      if (archived(row)) return yield* new NoSuchSession({ id, message: `${id} was archived` })

      return id
    })

  const resolveEdges = (
    edges: ReadonlyArray<{ readonly from: string; readonly to: string; readonly remote?: string | undefined }>,
  ) =>
    Effect.forEach(edges, (edge) =>
      Effect.gen(function* () {
        const from = yield* resolveLiveLocal(edge.from)
        const to = edge.remote === undefined ? yield* resolveLiveLocal(edge.to) : edge.to

        return { from, to, ...(edge.remote !== undefined && { remote: edge.remote }) }
      }),
    )

  const place = Effect.fn("Inbound.place")(function* (
    remote: string,
    project: string,
    reportTo: string | undefined,
    input: RemoteSessionSync,
  ) {
    const prompt = input.handoff?.input ?? input.prompt
    const bytes = new TextEncoder().encode(prompt).length

    if (bytes > PROMPT_MAX) return yield* new PromptTooLarge({ bytes })
    const wanted = wantedOf(input.start)

    if (wanted.length === 0) return yield* new NoProject({ message: `${self.name} got no repository to run in` })
    const folders = wanted.flatMap((w) => (w.folder === undefined ? [] : [w.folder]))

    const clashing = folders.some((f, i) => folders.findIndex((g) => sameWorktreeBucket(f, g)) !== i)

    if (!folders.every(safeRepositoryDirectory) || clashing)
      return yield* new NoProject({ message: `${self.name} refuses the folder names ${folders.join(", ")}` })

    const rows: ReadonlyArray<Checkout> = yield* Effect.forEach(
      yield* remoteStore.projectCheckouts,
      (row) => Effect.map(git.remoteUrl(row.path), (remoteUrl) => ({ ...row, remote: remoteUrl })),
      { concurrency: 8 },
    )

    const identities = new Map(
      wanted.some((w) => w.identity !== undefined)
        ? yield* Effect.forEach(
            rows,
            (row) =>
              Effect.map(
                row.remote === undefined ? Effect.succeed(undefined) : repositoryIdentity(row.remote),
                (id) => [row, id] as const,
              ),
            { concurrency: 8 },
          )
        : [],
    )

    const exactly = (w: Wanted) => (row: Checkout) => row.remote === w.repository
    const alike = (w: Wanted) => (row: Checkout) => w.identity !== undefined && identities.get(row) === w.identity
    const holds = (w: Wanted) => (row: Checkout) => exactly(w)(row) || alike(w)(row)
    const lacking = wanted.filter((w) => !rows.some(holds(w)))

    if (lacking.length > 0)
      return yield* new NoProject({
        message:
          input.start.repositories === undefined
            ? `${self.name} has no checkout of ${repositoriesNamed(lacking)}: clone it there and run vibest project add in it`
            : `${self.name} has no checkout of ${repositoriesNamed(lacking)}: clone ${lacking.length === 1 ? "it" : "them"} there beside the project's other repositories and run vibest project add in that folder`,
      })

    const pairedIn = (own: ReadonlyArray<Checkout>) => {
      const left = new Set(own)
      const taken = new Map<Wanted, Checkout>()

      const take = (w: Wanted, fits: (row: Checkout) => boolean) => {
        const row = own.find((r) => left.has(r) && fits(r))

        if (row === undefined) return
        left.delete(row)
        taken.set(w, row)
      }

      for (const w of wanted) take(w, exactly(w))

      for (const w of wanted) if (!taken.has(w)) take(w, alike(w))

      return wanted.every((w) => taken.has(w)) ? wanted.map((w) => ({ wanted: w, row: taken.get(w)! })) : undefined
    }

    const projects = [...new Set(rows.map((row) => row.id))].flatMap((id) => {
      const own = rows.filter((row) => row.id === id)
      const { directory } = own[0]!

      return directory === null ? [] : [{ id, directory, own }]
    })

    const shown = (list: ReadonlyArray<{ readonly id: string; readonly directory: string }>) =>
      list.map((p) => `${p.id} (${p.directory})`).join(", ")

    const holding = (list: typeof projects) =>
      list.flatMap((p) => {
        const pairs = p.own.length === wanted.length ? pairedIn(p.own) : undefined

        return pairs === undefined ? [] : [{ id: p.id, directory: p.directory, pairs }]
      })

    const { project: asked } = input.start

    const scope =
      asked === undefined
        ? projects
        : projects.filter(
            (p) =>
              p.id === asked ||
              (asked.length >= 8 && p.id.startsWith(asked)) ||
              p.directory.slice(p.directory.lastIndexOf("/") + 1) === asked,
          )

    if (asked !== undefined && scope.length !== 1)
      return yield* new NoProject({
        message:
          scope.length === 0
            ? `${self.name} has no project ${asked}; its projects: ${shown(projects)}`
            : `${asked} names several projects of ${self.name}: ${shown(scope)}`,
      })
    const legacy = input.start.repositories === undefined ? wanted[0] : undefined

    const candidates =
      legacy === undefined
        ? scope
        : scope.filter((p) =>
            p.own.some(scope.some((q) => q.own.some(exactly(legacy))) ? exactly(legacy) : alike(legacy)),
          )

    if (legacy !== undefined && candidates.length > 1)
      return yield* new NoProject({
        message: `${self.name} has several projects for ${legacy.repository}: ${shown(candidates)}; pass --project <id> to choose one`,
      })
    const found = holding(candidates)

    if (found.length === 0)
      return yield* new NoProject({
        message:
          asked !== undefined
            ? `${self.name}'s project ${shown(scope)} does not hold exactly ${repositoriesNamed(wanted)}`
            : legacy !== undefined && candidates.length === 1
              ? `${self.name} has no project whose repositories are exactly ${repositoriesNamed(wanted)}: its project ${shown(candidates)} holds other repositories too`
              : `${self.name} has no project whose repositories are exactly ${repositoriesNamed(wanted)}: add one there with vibest project add`,
      })

    if (found.length > 1)
      return yield* new NoProject({
        message: `${self.name} has several projects for ${repositoriesNamed(wanted)}: ${shown(found)}; pass --project <id> to choose one`,
      })
    const target = found[0]!

    const missing = (yield* Effect.forEach(target.pairs, (pair) =>
      Effect.map(git.hasCommit(pair.row.path, pair.wanted.commit), (has) => (has ? [] : [pair])),
    )).flat()

    if (missing.length > 0)
      return yield* new NoCommit({
        message: `${missing.map(({ wanted, row }) => `${self.name}'s checkout ${row.path} does not have ${wanted.commit}`).join("; ")}: push ${missing.length === 1 ? "it" : "them"} and fetch ${missing.length === 1 ? "it" : "them"} there`,
      })

    const spawned = yield* sessions
      .run({
        id: input.session,
        machine: { id: "local" },
        root: target.directory,
        projectId: target.id,
        name: input.name,
        prompt,
        agent: input.agent,
        harness: input.handoff === undefined ? input.harness : input.handoff.harness,
        provider: input.handoff === undefined ? input.provider : input.handoff.provider,
        model: input.handoff === undefined ? input.model : input.handoff.model,
        runtime: input.runtime,
        request: input.session,
        ...(input.start.repositories === undefined && target.pairs[0]!.row.path === target.directory
          ? { commit: target.pairs[0]!.wanted.commit }
          : { folders: target.pairs.map(pinned) }),
        origin: { remote, project, reportTo },
        files: input.files,
      })
      .pipe(
        Effect.catchTag("NoRuntime", (e) => new NoRuntime({ message: `${self.name}: ${e.message}` })),
        Effect.catchTag("LinkRefused", Effect.die),
        Effect.catchTag("AmbiguousSession", Effect.die),
        Effect.catchTags({ NoSuchIssue: Effect.die, AmbiguousIssue: Effect.die }),
      )

    const links = (input.links ?? []).filter((link) => !(link.session === reportTo && link.remote === remote))

    if (links.length > 0)
      yield* sessionStore.linkSessions(
        links.map((link) => ({
          from: spawned.id,
          to: link.session,
          ...(link.remote !== self.id && { remote: link.remote }),
        })),
      )

    return spawned
  })

  const choiceOf = (choice: {
    readonly harness: string
    readonly provider?: string | null | undefined
    readonly model?: string | null | undefined
    readonly decidedBy?: Routing["decidedBy"] | undefined
    readonly trace?: Routing["trace"] | undefined
  }) => ({
    choice: {
      harness: choice.harness,
      ...(choice.provider != null && { provider: choice.provider }),
      ...(choice.model != null && { model: choice.model }),
      decidedBy: choice.decidedBy ?? {},
      trace: choice.trace ?? [],
    },
  })

  const refusal = (e: Error): RemoteSessionSyncSuccess => ({ refused: e.message })

  const ready = <R>(id: string, start: Effect.Effect<RemoteSessionSyncSuccess, never, R>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const subscription = yield* bus.subscribe([ProcessEvent.Ready, ProcessEvent.Ended])
        const answer = yield* start

        if (answer.refused !== undefined) return answer

        const first = yield* Stream.fromSubscription(subscription).pipe(
          Stream.filter((event) => event.data.sessionId === id),
          Stream.runHead,
          Effect.timeoutOption(START_TIMEOUT),
        )

        const event = Option.flatten(first)

        if (Option.isSome(event) && event.value.type === ProcessEvent.Ready.type) return answer
        yield* sessions.archive(id).pipe(Effect.ignore)

        return {
          refused: Option.isSome(event)
            ? `${id} did not start on ${self.name}: ${event.value.type === ProcessEvent.Ended.type ? (event.value.data.failure ?? event.value.data.reason) : "it ended"}`
            : `${id} did not start on ${self.name} in time`,
        }
      }),
    )

  const syncLock = yield* KeyedMutex.make<string>()

  return {
    sync: Effect.fn("Inbound.sync")(
      (remote: string, project: string, reportTo: string | undefined, input: RemoteSessionSync) =>
        syncLock.withLock(input.session)(
          Effect.gen(function* () {
            const existing = yield* sessionStore.getSession(input.session)

            if (existing === undefined) {
              if (input.archived === true) return {}

              const placed = place(remote, project, reportTo, input).pipe(
                Effect.map(choiceOf),
                Effect.catch((e) => Effect.succeed(refusal(e))),
              )

              return yield* input.handoff === undefined ? placed : ready(input.session, placed)
            }

            if ((yield* sessionStore.originRemote(input.session)) !== remote)
              return { refused: `${self.name} already has another session ${input.session}` }

            if (input.archived === true)
              return archived(existing)
                ? {}
                : yield* sessions.archive(input.session).pipe(
                    Effect.as({}),
                    Effect.catch((e) => Effect.succeed(refusal(e))),
                  )

            if (archived(existing))
              return input.handoff === undefined
                ? { archived: true }
                : { refused: `${input.session} ran on ${self.name} before and was archived there; it cannot come back` }

            if (input.handoff === undefined) return choiceOf(existing.choice)
            const machine = yield* remoteStore.nameForRemote(remote)

            return yield* sessions
              .handoff(
                input.session,
                { harness: input.handoff.harness, provider: input.handoff.provider, model: input.handoff.model },
                reportTo === undefined
                  ? { type: "user" }
                  : { type: "agent", session: reportTo, ...(machine !== undefined && { machine }) },
              )
              .pipe(
                Effect.map(choiceOf),
                Effect.catch((e) => Effect.succeed(refusal(e))),
              )
          }),
        ),
    ),

    reconcile: Effect.fn("Inbound.reconcile")(function* (remote: string, kept: ReadonlyArray<string>) {
      const keep = new Set(kept)

      for (const id of yield* sessionStore.replicasFrom(remote))
        if (!keep.has(id)) yield* sessions.archive(id).pipe(Effect.ignore)
    }),

    outbox: (remote: string): Stream.Stream<OutboxItem> =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* bus.subscribe([MachineEvent.OutboxQueued])
          const slot = yield* Queue.sliding<void>(1)
          yield* Stream.fromSubscription(subscription).pipe(
            Stream.filter((event) => event.data.remoteId === remote),
            Stream.runForEach(() => Queue.offer(slot, undefined)),
            Effect.forkScoped,
          )
          let cursor = 0

          const pages = Stream.paginate(undefined, () =>
            remoteStore.outboxOf(remote, cursor, OUTBOX_PAGE).pipe(
              Effect.map((rows) => {
                cursor = rows.at(-1)?.seq ?? cursor

                return [
                  rows.map(outboxItem),
                  rows.length < OUTBOX_PAGE ? Option.none() : Option.some(undefined),
                ] as const
              }),
            ),
          )

          return Stream.concat(Stream.make(undefined), Stream.fromQueue(slot)).pipe(
            Stream.flatMap(() => pages, { concurrency: 1 }),
          )
        }),
      ),

    ack: Effect.fn("Inbound.ack")((remote: string, ids: ReadonlyArray<string>) => remoteStore.ackOutbox(remote, ids)),

    link: Effect.fn("Inbound.link")(
      (edges: ReadonlyArray<{ readonly from: string; readonly to: string; readonly remote?: string | undefined }>) =>
        resolveEdges(edges).pipe(
          Effect.flatMap(sessionStore.linkSessions),
          Effect.map((linked) => ({ edges: linked })),
        ),
    ),

    unlink: Effect.fn("Inbound.unlink")(
      (edges: ReadonlyArray<{ readonly from: string; readonly to: string; readonly remote?: string | undefined }>) =>
        resolveEdges(edges).pipe(
          Effect.flatMap(sessionStore.unlinkSessions),
          Effect.map((unlinked) => ({ edges: unlinked })),
        ),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Inbound") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [Bus.node, SessionStore.node, RemoteStore.node, Git.node, Session.node, Identity.node],
})
