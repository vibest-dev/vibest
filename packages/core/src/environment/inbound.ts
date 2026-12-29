import {
  Environment,
  NoCommit,
  NoProject,
  type OutboxItem,
  PROMPT_MAX,
  PromptTooLarge,
} from "@vibest/schema/environment"
import { EnvironmentEvent } from "@vibest/schema/environment-event"
import { shellQuote } from "@vibest/schema/layout"
import { NoRuntime, Session as SessionSchema, SessionNotFound } from "@vibest/schema/session"
import type { RemoteRunInput, SessionStart } from "@vibest/schema/session-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Option, Queue, Stream } from "effect"

import { Bus } from "../bus.ts"
import { archived } from "../database/rows.ts"
import { Identity } from "../identity.ts"
import { safeRepositoryDirectory, sameWorktreeBucket } from "../paths.ts"
import { repositoryIdentity } from "../project/repository-url.ts"
import type { OutboxRow } from "../remote/sql.ts"
import { RemoteStore } from "../remote/store.ts"
import { Session } from "../session.ts"
import { SessionStore } from "../session/store.ts"
import { Git } from "../worktree/git.ts"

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

const outboxItem = (row: OutboxRow): OutboxItem => ({
  itemId: row.id,
  ...(row.requestId !== null && { requestId: row.requestId }),
  sessionId: SessionSchema.Id.make(row.sessionId),
  recipientSessionId: SessionSchema.Id.make(row.recipientSessionId),
  type: row.type,
  text: row.text,
  ...(row.actor !== null && { actor: row.actor }),
})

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

      if (row === undefined) return yield* new SessionNotFound({ sessionId: id, message: `No session ${id} here` })

      if (archived(row)) return yield* new SessionNotFound({ sessionId: id, message: `${id} was archived` })

      return id
    })

  const resolveEnd = (end: SessionSchema.Ref) =>
    end.environmentId === self.id
      ? Effect.map(resolveLiveLocal(end.sessionId), (sessionId) => ({ environmentId: self.id, sessionId }))
      : Effect.succeed(end)

  const resolveEdges = (edges: ReadonlyArray<SessionSchema.Edge>) =>
    Effect.forEach(edges, (edge) =>
      edge.from.environmentId !== self.id && edge.to.environmentId !== self.id
        ? Effect.fail(
            new SessionNotFound({
              sessionId: edge.to.sessionId,
              message: "Neither endpoint belongs to this environment",
            }),
          )
        : Effect.all({ from: resolveEnd(edge.from), to: resolveEnd(edge.to) }),
    )

  const applyEdges = (apply: typeof sessionStore.linkSessions) => (edges: ReadonlyArray<SessionSchema.Edge>) =>
    resolveEdges(edges).pipe(
      Effect.tap((resolved) => apply(resolved)),
      Effect.map((resolved) => ({ edges: resolved })),
    )

  const place = Effect.fn("Inbound.place")(function* (
    remote: string,
    project: string,
    reportTo: string | undefined,
    input: RemoteRunInput,
  ) {
    const bytes = new TextEncoder().encode(input.prompt).length

    if (bytes > PROMPT_MAX) return yield* new PromptTooLarge({ bytes })
    const called = yield* remoteStore.calledByRemote(remote)
    const who = (called ?? "").trim() || self.name.trim() || self.id
    const wanted = wantedOf(input.start)

    if (wanted.length === 0) return yield* new NoProject({ message: `${who} got no repository to run in` })
    const folders = wanted.flatMap((w) => (w.folder === undefined ? [] : [w.folder]))

    const clashing = folders.some((f, i) => folders.findIndex((g) => sameWorktreeBucket(f, g)) !== i)

    if (!folders.every(safeRepositoryDirectory) || clashing)
      return yield* new NoProject({ message: `${who} refuses the folder names ${folders.join(", ")}` })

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
      return yield* input.start.repositories === undefined
        ? new NoProject({
            message: `${who} has no checkout of ${repositoriesNamed(lacking)}`,
            action: `Run vibest project clone ${shellQuote(lacking[0]!.repository)} --environment ${shellQuote(who)}, then run it again; no session was started.`,
          })
        : new NoProject({
            message: `${who} has no checkout of ${repositoriesNamed(lacking)} beside the project's other repositories`,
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

    const { projectId: asked } = input.start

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
            ? `${who} has no project ${asked}; its projects: ${shown(projects)}`
            : `${asked} names several projects of ${who}: ${shown(scope)}`,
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
        message: `${who} has several projects for ${legacy.repository}: ${shown(candidates)}`,
        action: "Pass --project <id>, then run it again; no session was started.",
      })
    const found = holding(candidates)

    if (found.length === 0)
      return yield* new NoProject({
        message:
          asked !== undefined
            ? `${who}'s project ${shown(scope)} does not hold exactly ${repositoriesNamed(wanted)}`
            : legacy !== undefined && candidates.length === 1
              ? `${who} has no project whose repositories are exactly ${repositoriesNamed(wanted)}: its project ${shown(candidates)} holds other repositories too`
              : `${who} has no project whose repositories are exactly ${repositoriesNamed(wanted)}: add one there with vibest project add`,
      })

    if (found.length > 1)
      return yield* new NoProject({
        message: `${who} has several projects for ${repositoriesNamed(wanted)}: ${shown(found)}`,
        action: "Pass --project <id>, then run it again; no session was started.",
      })
    const target = found[0]!

    const missing = (yield* Effect.forEach(target.pairs, (pair) =>
      Effect.map(git.hasCommit(pair.row.path, pair.wanted.commit), (has) => (has ? [] : [pair])),
    )).flat()

    if (missing.length > 0)
      return yield* new NoCommit({
        message: missing
          .map(({ wanted, row }) => `${who}'s checkout ${row.path} does not have ${wanted.commit}`)
          .join("; "),
        action:
          missing.length === 1
            ? `Push it, run git -C ${shellQuote(missing[0]!.row.path)} fetch on ${shellQuote(who)}, then run it again; no session was started.`
            : `Push them, run ${missing.map(({ row }) => `git -C ${shellQuote(row.path)} fetch`).join(" and ")} on ${shellQuote(who)}, then run it again; no session was started.`,
      })

    const ran = yield* sessions
      .run({
        root: target.directory,
        projectId: target.id,
        name: input.title,
        prompt: input.prompt,
        agent: input.agent,
        harness: input.harness,
        provider: input.provider,
        model: input.model,
        runtime: input.runtime,
        request: input.requestId,
        ...(input.start.repositories === undefined && target.pairs[0]!.row.path === target.directory
          ? { commit: target.pairs[0]!.wanted.commit }
          : { folders: target.pairs.map(pinned) }),
        origin: {
          environmentId: Environment.Id.make(remote),
          projectId: project,
          sessionId: reportTo === undefined ? undefined : SessionSchema.Id.make(reportTo),
        },
        files: input.files,
      })
      .pipe(
        Effect.catchTag("NoRuntime", (e) => new NoRuntime({ message: `${self.name}: ${e.message}` })),
        Effect.catchTag("LinkRefused", Effect.die),
        Effect.catchTag("AmbiguousSession", Effect.die),
        Effect.catchTags({ IssueNotFound: Effect.die, AmbiguousIssue: Effect.die }),
      )

    return ran
  })

  return {
    run: place,

    outbox: (remote: string): Stream.Stream<OutboxItem> =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* bus.subscribe([EnvironmentEvent.OutboxQueued])
          const slot = yield* Queue.sliding<void>(1)
          yield* Stream.fromSubscription(subscription).pipe(
            Stream.filter((event) => event.data.environmentId === remote),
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

    link: Effect.fn("Inbound.link")(applyEdges(sessionStore.linkSessions)),

    unlink: Effect.fn("Inbound.unlink")(applyEdges(sessionStore.unlinkSessions)),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Inbound") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [Bus.node, SessionStore.node, RemoteStore.node, Git.node, Session.node, Identity.node],
})
