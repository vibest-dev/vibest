import { type Runtime } from "@vibest/plugin/builtin"
import { Host } from "@vibest/plugin/host"
import {
  connectedAction,
  type Environment,
  Name as EnvironmentName,
  EnvironmentAlreadyAdded,
  EnvironmentFailed,
  EnvironmentIncompatible,
  type EnvironmentKind,
  type EnvironmentStatus,
  EnvironmentUnavailable,
  EnvironmentUpgradeFailed,
  loginAction,
  type OutboxItem,
  EnvironmentNotFound,
  upgradeAction,
} from "@vibest/schema/environment"
import type { Status as RuntimeStatus } from "@vibest/schema/runtime"
import { compareVersions } from "@vibest/schema/semver"
import type { Session } from "@vibest/schema/session"
import type { TerminalTarget } from "@vibest/schema/terminal"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Array as Arr,
  Cause,
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Exit,
  Schema,
  Fiber,
  Layer,
  Match,
  Predicate,
  PubSub,
  Queue,
  Schedule,
  Scope,
  Stream,
} from "effect"

import { App } from "../app.ts"
import { PlatformNode } from "../effect/platform.ts"
import { Identity } from "../identity.ts"
import { errorMessage, type EnvironmentHook, type PluginNote, Plugins } from "../plugin.ts"
import * as Reactor from "../reactor.ts"
import { EnvironmentInfo } from "../remote/environment-info.ts"
import type { EnvironmentRow } from "../remote/sql.ts"
import { RemoteStore } from "../remote/store.ts"
import { Runtimes } from "../runtime/registry.ts"
import { SessionStore } from "../session/store.ts"
import { InviteCode } from "./invite-code.ts"
import { EXIT_WAIT, Link, EnvironmentDown, type EnvironmentRejected, unrejected } from "./link.ts"

export * as Environments from "./environments.ts"

const ENVIRONMENT_TIMEOUT = Duration.seconds(30)
const RESTARTED_TIMEOUT = Duration.seconds(90)
export const RETRY_FIRST = Duration.millis(250)
const RETRY_MAX = Duration.seconds(30)
const RESUBSCRIBE = Host.reconnectSchedule({ first: RETRY_FIRST, max: RETRY_MAX })
const ACK_GROUP = 50
export const LOGIN_RETRY = [Duration.minutes(2), Duration.minutes(5), Duration.minutes(10)] as const

const cannotShow = (name: string, kind: string) =>
  `${name}'s ${kind} agents cannot be shown here; vibest read <id> reads them`

const shownKind = (here: ReadonlyArray<{ readonly id: string; readonly name?: string }>, kind: string) =>
  here.find((runtime) => runtime.id === kind)?.name ?? kind

const UNSAFE = /[\p{Cc}\s]/u

export const nameProblem = (name: string) =>
  Schema.is(EnvironmentName)(name)
    ? undefined
    : `environment name ${JSON.stringify(name)}: use only letters, digits, -, _ and ., and not . or .. alone`

export const targetProblem = (target: string) => {
  const at = target.indexOf("@")

  if (target === "") return "the ssh target is empty"

  if (new TextEncoder().encode(target).length > 1024) return "the ssh target is longer than 1024 bytes"

  if (UNSAFE.test(target)) return "the ssh target has a space or a control character"

  if (target.startsWith("-")) return "the ssh target starts with -"

  if (at !== -1 && target.slice(0, at).includes(":"))
    return "the ssh target names a password; use a key (ssh-agent or ~/.ssh/config)"

  return undefined
}

const noteText = (note: PluginNote) => `${note.message}${note.fix === undefined ? "" : `; fix: ${note.fix}`}`

interface View {
  readonly terminals: ReadonlyMap<string, Runtime.Terminal>
  readonly as?: string | undefined
  readonly note?: string | undefined
}

const NONE: ReadonlyMap<string, Runtime.Terminal> = new Map()

export type EnvironmentChange = Data.TaggedEnum<{
  readonly Updated: {
    readonly environment: Environment.Info
    readonly link: Link.Link | undefined
  }
  readonly Removed: {
    readonly environmentId: Environment.Id
  }
}>

const EnvironmentChanges = Data.taggedEnum<EnvironmentChange>()

type Entry = {
  readonly row: EnvironmentRow
  readonly status: EnvironmentStatus
  readonly why?: string | undefined
  readonly version?: string | undefined
  readonly kind?: EnvironmentKind | undefined
  readonly link?: Link.Link | undefined
}

const make = Effect.gen(function* () {
  const remoteStore = yield* RemoteStore.Service
  const sessionStore = yield* SessionStore.Service
  const self = yield* Identity.Service

  const scope = yield* Effect.scope
  const { open, version, upgrade } = yield* Link.Service
  const { version: ours } = yield* App.Service
  const plugins = yield* Plugins.Service
  const runtimes = yield* Runtimes.Service
  const entries = new Map<Environment.Id, Entry>()
  const fibers = new Map<Environment.Id, Fiber.Fiber<void>>()

  const noted = new Map<
    Environment.Id,
    Map<string, { readonly notes: ReadonlyArray<PluginNote>; readonly at: number }>
  >()

  const lock = yield* KeyedMutex.make<Environment.Id>()
  const changes = yield* PubSub.unbounded<EnvironmentChange>()

  const savedAs = ({ name, environmentId }: Pick<EnvironmentRow, "name" | "environmentId">) =>
    name.trim() === "" ||
    [...entries.values()].some(({ row }) => row.name === name && row.environmentId !== environmentId)
      ? environmentId
      : name

  const outdated = (entry: Entry): Entry =>
    entry.status === "connected" && entry.link !== undefined && !entry.link.offered.has("event.subscribe")
      ? {
          ...entry,
          status: "needs_upgrade",
          why: `${entry.row.name} runs vibest ${entry.link.version}, which has no event.subscribe; ${entry.link.advice(savedAs(entry.row))}`,
        }
      : entry

  const info = (entry: Entry): Environment.Info => EnvironmentInfo.info(outdated(entry))

  const heard = (environmentId: Environment.Id, rows: ReadonlyArray<RuntimeStatus> | undefined) =>
    runtimes.heard(environmentId, rows ?? [])

  const reported = (environmentId: Environment.Id) => Effect.map(runtimes.at(environmentId), (rows) => rows ?? [])

  const entryOf = (row: EnvironmentRow): Entry => ({
    ...(entries.get(row.environmentId) ?? { status: "connecting" as const }),
    row,
  })

  const fire = (entry: Entry, hook: EnvironmentHook, runtime?: string) =>
    Effect.gen(function* () {
      const row = entry.row

      const fired = yield* plugins.environment(
        hook,
        { ...info(entry), runtimes: yield* reported(row.environmentId) },
        runtime,
      )

      if (hook === "connect.after") {
        const at = yield* Clock.currentTimeMillis
        const kept = noted.get(row.environmentId) ?? new Map()

        for (const plugin of fired.plugins) {
          const notes = fired.notes.filter((note) => note.plugin === plugin && note.kept !== false)

          if (notes.length === 0) kept.delete(plugin)
          else kept.set(plugin, { notes, at })
        }

        noted.set(row.environmentId, kept)
      }

      return fired.notes
    })

  const coreNotes = ({ name, environmentId }: EnvironmentRow) =>
    Effect.map(Effect.zip(runtimes.all, reported(environmentId)), ([here, there]) =>
      there
        .filter((r) => !here.some((h) => h.id === r.runtime && h.locate !== undefined))
        .map((r): PluginNote => ({ message: cannotShow(name, shownKind(here, r.runtime)) })),
    )

  const unrepaired = new Map<string, string>()

  type Seen = View & {
    readonly repair?: { readonly row: EnvironmentRow; readonly key: string; readonly fallback: string } | undefined
  }

  const view = Effect.fn("Environments.view")(function* (
    environmentId: Environment.Id,
    kind: string,
    sessions: ReadonlyMap<string, TerminalTarget>,
  ): Effect.fn.Return<Seen> {
    const row = yield* remoteStore.environment(environmentId)
    const name = row?.name ?? environmentId
    const here = yield* runtimes.all
    const locate = here.find((r) => r.id === kind)?.locate
    const label = shownKind(here, kind)

    if (row === undefined || locate === undefined) return { terminals: NONE, note: cannotShow(name, label) }
    const seen = yield* runtimes.at(environmentId)
    const status = seen?.find((r) => r.runtime === kind)

    if (status?.link === undefined)
      return {
        terminals: NONE,
        note:
          seen === undefined
            ? `${name} has not answered since vibestd started`
            : status === undefined
              ? `${name} has no ${kind} runtime`
              : `${kind} on ${name} is ${status.status}${status.reason ? ` (${status.reason})` : ""}`,
      }

    const found = yield* locate(
      {
        environmentName: row.name,
        target: row.address.type === "ssh" ? row.address.destination : undefined,
        link: status.link,
      },
      sessions,
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.succeed({
          missing: false,
          terminals: NONE,
          note: `${kind} here could not look for ${name}: ${errorMessage(cause)}`,
        }),
      ),
    )

    const key = `${environmentId}\0${kind}`

    if (!found.missing) {
      unrepaired.delete(key)

      return found
    }

    return {
      terminals: NONE,
      note: found.note,
      repair: { row, key, fallback: `${name}'s agents are not in ${label} here` },
    }
  })

  const look = (environmentId: Environment.Id, kind: string, sessions: ReadonlyMap<string, TerminalTarget>) =>
    Effect.map(view(environmentId, kind, sessions), (found): View =>
      found.repair === undefined
        ? found
        : { terminals: NONE, note: found.note ?? unrepaired.get(found.repair.key) ?? found.repair.fallback },
    )

  const ensure = Effect.fn("Environments.ensure")((environmentId: Environment.Id, kind: string) =>
    lock.withLock(environmentId)(
      Effect.gen(function* (): Effect.fn.Return<View> {
        const first = yield* view(environmentId, kind, new Map())

        if (first.repair === undefined) return first
        const notes = yield* fire(entryOf(first.repair.row), "connect.after", kind)
        const again = yield* view(environmentId, kind, new Map())

        if (again.repair === undefined) return again
        const note = again.note ?? (notes.map(noteText).join("; ") || again.repair.fallback)
        unrepaired.set(again.repair.key, note)

        return { terminals: NONE, note }
      }),
    ),
  )

  const set = (entry: Entry) =>
    Effect.gen(function* () {
      const { environmentId, name } = entry.row
      const before = entries.get(environmentId)
      entries.set(environmentId, entry)

      yield* PubSub.publish(
        changes,
        EnvironmentChanges.Updated({
          environment: info(entry),
          link: entry.status === "connected" ? entry.link : undefined,
        }),
      )

      if (before?.status !== entry.status || before.why !== entry.why)
        yield* Effect.logInfo(`environment ${name}: ${entry.status}${entry.why ? ` (${entry.why})` : ""}`)
    })

  const receive = (row: EnvironmentRow, link: Link.Link, stored: Queue.Queue<string, Cause.Done>, item: OutboxItem) =>
    Effect.gen(function* () {
      const name = (yield* remoteStore.nameForRemote(row.environmentId)) ?? row.name
      const sender = item.sessionId

      const outcome = yield* remoteStore.receiveRemoteItem({
        id: item.itemId,
        requestId: item.requestId,
        environmentId: row.environmentId,
        recipient: item.recipientSessionId,
        type: item.type,
        sender,
        environmentName: name,
        ...(item.actor !== undefined && { actor: item.actor }),
        text: item.text,
      })

      if (outcome === "held")
        return yield* Effect.logWarning(
          "Incoming transfer held without acknowledgement; reconcile its receipt or link",
          {
            environmentId: row.environmentId,
            senderSessionId: sender,
            recipientSessionId: item.recipientSessionId,
          },
        )

      if (outcome === "unknown")
        yield* Effect.logWarning(
          `${name}: dropped a ${item.type} for session ${item.recipientSessionId}, which this vibestd does not have`,
        )

      if (outcome === "ungranted") {
        yield* Effect.logWarning(
          `${name}: dropped a ${item.type} from ${sender} for session ${item.recipientSessionId}, which has no link to ${name}`,
        )

        if (item.type === "send") {
          const actor = yield* remoteStore.sessionActorOf(item.recipientSessionId)

          const projectId = yield* sessionStore.projectOfSession(item.recipientSessionId)

          yield* askLink(link, "session.send", (found) =>
            found.send(
              sender,
              {
                text: `Your message to ${item.recipientSessionId} was not delivered: no link from ${sender} to ${item.recipientSessionId}; link them with vibest session link\n\n${item.text}`,
                actor,
              },
              { projectId },
            ),
          ).pipe(
            Effect.catch((e) =>
              Effect.logWarning(`${name}: could not tell ${sender} that its message was not delivered: ${e.message}`),
            ),
          )
        }
      }

      if (outcome === "queued" || outcome === "duplicate") return yield* Queue.offer(stored, item.itemId)

      yield* link.ack([item.itemId])
    })

  const takeOutbox = (row: EnvironmentRow, link: Link.Link) =>
    Effect.gen(function* () {
      const stored = yield* Queue.unbounded<string, Cause.Done>()

      const received = link.outbox.pipe(
        Stream.runForEach((item) => receive(row, link, stored, item)),
        Effect.andThen(Queue.end(stored)),
      )

      const acknowledged = Stream.fromQueue(stored).pipe(
        Stream.runForEachArray((ids) => Effect.forEach(Arr.chunksOf(ids, ACK_GROUP), link.ack, { discard: true })),
      )

      yield* Effect.all([received, acknowledged], { concurrency: 2, discard: true })
    })

  const changed = (row: EnvironmentRow, status: RuntimeStatus) =>
    Effect.gen(function* () {
      const before = (yield* reported(row.environmentId)).find((r) => r.runtime === status.runtime)
      yield* runtimes.report(row.environmentId, status)

      if (status.status === "online" && before?.status !== "online")
        yield* lock.withLock(row.environmentId)(fire(entryOf(row), "connect.after", status.runtime))
    })

  type First = {
    readonly row: EnvironmentRow
    readonly opened: Link.Opened
    readonly scope: Scope.Closeable
  }

  const connection = (row: EnvironmentRow, first: First | undefined) =>
    Effect.gen(function* () {
      if (first !== undefined) yield* Effect.addFinalizer(() => Scope.close(first.scope, Exit.void))

      const opened = first?.opened ?? (yield* open(row.name, row.address, savedAs(row)))

      if (opened.hello.environmentId !== row.environmentId)
        return yield* new EnvironmentDown({
          message: `a different vibestd answers there (${opened.hello.environmentId.slice(0, 8)})`,
          stop: "different",
        })
      yield* remoteStore.environmentConnected(row.environmentId)
      yield* heard(row.environmentId, opened.hello.runtimes)
      yield* set({
        row,
        status: "connected",
        version: opened.version,
        kind: opened.hello.kind,
        link: opened.link,
      })

      if (first === undefined)
        yield* Effect.forkScoped(lock.withLock(row.environmentId)(fire(entryOf(row), "connect.after")))
      const link = opened.link

      const reread = Effect.flatMap(link.report, ({ runtimes }) =>
        Effect.forEach(runtimes ?? [], (status) => changed(row, status), { discard: true }),
      )

      const followed = link.events(["runtime.status"]).pipe(
        Stream.runForEach((item) =>
          Match.value(item).pipe(
            Match.when({ type: "server.connected" }, () => reread),
            Match.when({ type: "runtime.status" }, ({ data }) => changed(row, data)),
            Match.orElse(() => Effect.void),
          ),
        ),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : Effect.logWarning(`${row.name}'s runtime status changes stopped reaching this vibestd`, cause),
        ),
        Effect.repeat({ schedule: RESUBSCRIBE, while: () => entries.get(row.environmentId)?.link === link }),
      )

      if (link.offered.has("event.subscribe")) yield* Effect.forkScoped(followed)

      const outbox = takeOutbox(row, link).pipe(
        Effect.matchCauseEffect({
          onSuccess: () => Effect.void,
          onFailure: (cause) => (Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.void),
        }),
        Effect.andThen(set({ row, status: "connecting", kind: opened.hello.kind })),
        Effect.andThen(Effect.sleep(EXIT_WAIT)),
        Effect.as(undefined),
      )

      const ended = yield* link.exited.pipe(Effect.raceFirst(outbox))

      if (ended?.stop === "refused") return yield* ended

      return yield* new EnvironmentDown({ message: `${row.name} dropped the line`, held: true })
    }).pipe(Effect.scoped)

  const supervise = (environmentId: Environment.Id, first: First | undefined) =>
    Effect.gen(function* () {
      let given = first
      let backoff = RETRY_FIRST
      let logins = 0
      const initial = first?.row ?? (yield* remoteStore.environment(environmentId))

      if (initial === undefined) return
      yield* set({ row: initial, status: "connecting", kind: entries.get(environmentId)?.kind })

      for (;;) {
        const row = given?.row ?? (yield* remoteStore.environment(environmentId))

        if (row === undefined) return
        const down = yield* connection(row, given).pipe(Effect.flip)
        given = undefined
        const kind = entries.get(environmentId)?.kind

        if (down.held === true) {
          backoff = RETRY_FIRST
          logins = 0
          yield* set({ row, status: "connecting", kind })
          continue
        }

        if (down.stop === "login") {
          yield* set({ row, status: "needs_login", why: down.message, kind })
          yield* Effect.sleep(LOGIN_RETRY[Math.min(logins++, LOGIN_RETRY.length - 1)]!)
          continue
        }

        yield* set({
          row,
          status: down.stop === "mismatch" ? "needs_upgrade" : "unreachable",
          why: down.message,
          kind: down.stop === "different" ? undefined : kind,
        })

        if (down.stop === "refused") return
        yield* Effect.sleep(backoff)
        backoff = Duration.min(Duration.times(backoff, 2), RETRY_MAX)
      }
    })

  const stop = (environmentId: Environment.Id) =>
    Effect.suspend(() => {
      const running = fibers.get(environmentId)

      return running === undefined || !fibers.delete(environmentId) ? Effect.void : Fiber.interrupt(running)
    })

  const start = (environmentId: Environment.Id, first?: First) =>
    Effect.gen(function* () {
      yield* stop(environmentId)
      fibers.set(
        environmentId,
        yield* Effect.forkIn(supervise(environmentId, first), scope, { startImmediately: true }),
      )
    })

  yield* Effect.forkIn(
    Effect.gen(function* () {
      yield* plugins.settled
      yield* runtimes.added.pipe(
        Stream.runForEach((started) =>
          Effect.flatMap(remoteStore.environments, (rows) =>
            Effect.forEach(
              rows.filter((row) => entries.get(row.environmentId)?.status === "connected"),
              (row) =>
                Effect.forEach(started, (runtime) =>
                  lock.withLock(row.environmentId)(fire(entryOf(row), "connect.after", runtime)),
                ),
              { concurrency: "unbounded", discard: true },
            ),
          ),
        ),
        Effect.forkIn(scope, { startImmediately: true }),
      )
      yield* runtimes.mirrors.pipe(
        Stream.runForEach(() => publishHere),
        Effect.forkIn(scope, { startImmediately: true }),
      )

      const saved = yield* remoteStore.environments

      for (const row of saved) entries.set(row.environmentId, entryOf(row))

      for (const row of saved) yield* start(row.environmentId)
    }).pipe(Reactor.logFailure("environments")),
    scope,
  )

  const failed = (message: string) => new EnvironmentFailed({ message })

  const unavailable = (row: EnvironmentRow, entry: Entry | undefined) => {
    const { environmentId } = row
    const who = savedAs(entry?.row ?? row)

    if (entry?.status === "needs_upgrade")
      return new EnvironmentIncompatible({
        environmentId,
        targetType: entry.row.address.type,
        message: entry.why ?? `${who} runs another vibest generation`,
        action: upgradeAction(who),
      })

    if (entry?.status === "needs_login")
      return new EnvironmentUnavailable({
        environmentId,
        status: "needs_login",
        message: `${who} needs a login typed by a person; in a terminal: vibest environment login ${who}`,
        action: loginAction(who),
      })

    return new EnvironmentUnavailable({
      environmentId,
      status: entry?.status ?? "connecting",
      message:
        entry === undefined || entry.status === "connecting"
          ? `still connecting to ${who}`
          : `${who} is unreachable: ${entry.why ?? "the connection failed"}`,
      action: connectedAction(who),
    })
  }

  const states = Effect.map(remoteStore.environments, (rows) => rows.map((row) => info(entryOf(row))))

  const listing = Effect.flatMap(states, (rows) =>
    Effect.forEach(
      rows,
      (environment) =>
        Effect.gen(function* () {
          const rows = yield* reported(environment.environmentId)

          const here = yield* Effect.forEach(
            rows,
            (r) =>
              (environment.status === "connected"
                ? look(environment.environmentId, r.runtime, new Map())
                : Effect.succeed<View>({ terminals: NONE, note: `${environment.name} is ${environment.status}` })
              ).pipe(Effect.map((view) => EnvironmentInfo.shown(r.runtime, view))),
            { concurrency: "unbounded" },
          )

          const notes = [...(noted.get(environment.environmentId)?.values() ?? [])].flatMap((kept) =>
            kept.notes.map((note) => ({ ...note, at: kept.at })),
          )

          return EnvironmentInfo.listed(environment, rows, here, notes)
        }),
      { concurrency: "unbounded" },
    ),
  )

  const publishHere = Effect.flatMap(listing, (rows) =>
    Effect.forEach(
      rows,
      ({ environmentId, here }) => {
        const entry = entries.get(environmentId)

        return entry?.status === "connected"
          ? PubSub.publish(
              changes,
              EnvironmentChanges.Updated({ environment: { ...info(entry), here }, link: entry.link }),
            )
          : Effect.void
      },
      { discard: true },
    ),
  )

  const viewTerminals = (
    environmentId: Environment.Id,
    sessions: ReadonlyArray<Pick<Session.Info, "sessionId" | "terminal">>,
  ) =>
    Effect.gen(function* () {
      const shown = sessions.filter((row) => row.terminal !== null)
      const kinds = [...new Set(shown.map((row) => row.terminal!.runtime))]

      const views = new Map(
        yield* Effect.forEach(
          kinds,
          (kind) =>
            look(
              environmentId,
              kind,
              new Map(
                shown.flatMap((row) =>
                  row.terminal !== null && row.terminal.runtime === kind
                    ? [[row.sessionId, row.terminal.target] as const]
                    : [],
                ),
              ),
            ).pipe(Effect.map((found) => [kind, found] as const)),
          { concurrency: "unbounded" },
        ),
      )

      return sessions.map((row) => {
        const found = row.terminal === null ? undefined : views.get(row.terminal.runtime)
        const target = found?.terminals.get(row.sessionId)

        return {
          terminal:
            row.terminal === null
              ? null
              : target !== undefined
                ? { runtime: row.terminal.runtime, target }
                : { runtime: row.terminal.runtime, environmentId, target: row.terminal.target },
          view: target === undefined ? found?.note : undefined,
        }
      })
    })

  const viewSessions = Effect.fn("Environments.viewSessions")(function* (
    environmentId: Environment.Id,
    rows: ReadonlyArray<Session.Info>,
  ) {
    const placed = yield* viewTerminals(environmentId, rows)

    return rows.map((row, i): Session.Info => ({
      ...row,
      environmentId,
      terminal: placed[i]!.terminal,
    }))
  })

  const offers = (link: Link.Link, op: string) =>
    link.offered.has(op)
      ? Effect.succeed(link)
      : Effect.fail(
          new EnvironmentIncompatible({
            environmentId: link.environmentId,
            targetType: link.targetType,
            message: `${link.name} runs vibest ${link.version}, which has no ${op}; ${link.advice(savedAs(link))}`,
            action: upgradeAction(savedAs(link)),
          }),
        )

  const askLink = <A, E>(
    link: Link.Link,
    op: string,
    f: (found: Link.Link) => Effect.Effect<A, E | EnvironmentRejected>,
  ) => Effect.flatMap(offers(link, op), f).pipe(Effect.mapError((e) => unrejected(e, savedAs(link))))

  const notFound = (environmentId: Environment.Id) =>
    Effect.flatMap(remoteStore.environments, (rows) =>
      Effect.fail(
        EnvironmentNotFound.of(
          environmentId,
          rows.map((row) => row.environmentId),
        ),
      ),
    )

  const known = Effect.fn("Environments.known")(function* (environmentId: Environment.Id) {
    const row = yield* remoteStore.environment(environmentId)

    if (row === undefined) return yield* notFound(environmentId)

    return row
  })

  const settled = (environmentId: Environment.Id, changed: PubSub.Subscription<EnvironmentChange>) =>
    Stream.fromSubscription(changed).pipe(
      Stream.filter(
        (c) =>
          Predicate.isTagged(c, "Updated") &&
          c.environment.environmentId === environmentId &&
          c.environment.status !== "connecting",
      ),
      Stream.runHead,
      Effect.timeoutOption(ENVIRONMENT_TIMEOUT),
    )

  const reconnect = Effect.fn("Environments.reconnect")(function* (environmentId: Environment.Id) {
    const changed = yield* PubSub.subscribe(changes)
    yield* lock.withLock(environmentId)(start(environmentId))
    yield* settled(environmentId, changed)
  }, Effect.scoped)

  const dialing = (environmentId: Environment.Id) => {
    const entry = entries.get(environmentId)

    return entry === undefined || entry.status === "connecting"
  }

  const link = Effect.fn("Environments.link")(function* (environmentId: Environment.Id) {
    const row = yield* known(environmentId)

    if (dialing(environmentId))
      yield* Effect.scoped(
        Effect.flatMap(PubSub.subscribe(changes), (changed) =>
          dialing(environmentId) ? settled(environmentId, changed) : Effect.void,
        ),
      )
    const entry = entries.get(environmentId)

    if (entry?.status === "connected" && entry.link !== undefined) return entry.link

    return yield* unavailable(row, entry)
  })

  const usable = (environmentId: Environment.Id, op: string) =>
    Effect.flatMap(link(environmentId), (found) => offers(found, op))

  const ask = <A, E>(
    environmentId: Environment.Id,
    op: string,
    f: (found: Link.Link) => Effect.Effect<A, E | EnvironmentRejected>,
  ) => Effect.flatMap(link(environmentId), (found) => askLink(found, op, f))

  return {
    add: Effect.fn("Environments.add")(function* (name: Environment.Name, target: Environment.Destination) {
      const invite = target.type === "iroh" ? InviteCode.decode(target.code) : undefined

      const problem =
        nameProblem(name) ??
        (target.type === "ssh"
          ? targetProblem(target.destination)
          : invite === undefined
            ? "the invite code is damaged; copy the whole command that vibest environment invite printed"
            : invite.environmentId === self.id
              ? `${name} is this vibestd`
              : undefined)

      if (problem !== undefined) return yield* failed(problem)
      const saved = invite === undefined ? undefined : yield* remoteStore.environment(invite.environmentId)

      if (saved !== undefined)
        return yield* new EnvironmentAlreadyAdded({ name: saved.name, environmentId: saved.environmentId })

      if (invite !== undefined && !(yield* remoteStore.keyFits(invite)))
        return yield* failed(
          `the code gives ${invite.environmentId} another key than the one known here, or its key belongs to another environment here; remove the old one (vibest environment ls, then vibest environment remove or vibest environment revoke), then use the code again`,
        )

      const route: Link.Route = target.type === "ssh" ? target : { type: "invite", invite: invite! }
      const pipe = yield* Scope.make()

      const opened = yield* open(name, route, undefined, (id) => savedAs({ name, environmentId: id })).pipe(
        Scope.provide(pipe),
        Effect.timeoutOrElse({
          duration: ENVIRONMENT_TIMEOUT,
          orElse: () => Effect.fail(new EnvironmentDown({ message: `${name} did not answer in 30 s` })),
        }),
        Effect.mapError((e) =>
          Match.value(e.stop).pipe(
            Match.when("mismatch", () => new EnvironmentIncompatible({ targetType: target.type, message: e.message })),
            Match.when(
              "login",
              () =>
                new EnvironmentUnavailable({
                  status: "needs_login",
                  targetType: target.type,
                  message: `${e.message}; set up a key or an agent so that ssh${target.type === "ssh" ? ` ${target.destination}` : ""} logs in without a prompt, then add it again`,
                }),
            ),
            Match.orElse(
              () => new EnvironmentUnavailable({ status: "unreachable", targetType: target.type, message: e.message }),
            ),
          ),
        ),
        Effect.onError(() => Scope.close(pipe, Exit.void)),
      )

      const id = opened.hello.environmentId

      if (invite !== undefined && id !== invite.environmentId) {
        yield* Scope.close(pipe, Exit.void)

        return yield* failed(`${name} answers as ${id}, not as ${invite.environmentId}, which the code names`)
      }

      const added =
        id === self.id
          ? undefined
          : yield* remoteStore.addEnvironment({ name, target: opened.address, environmentId: id })

      if (added === undefined) {
        yield* Scope.close(pipe, Exit.void)

        if (id === self.id) return yield* failed(`${name} is this vibestd`)
        const same = yield* remoteStore.environment(id)

        if (same !== undefined) return yield* new EnvironmentAlreadyAdded({ name: same.name, environmentId: id })

        return yield* failed(`The registration for ${id} changed while connecting; try again`)
      }

      yield* start(id, { row: added, opened, scope: pipe })
      yield* heard(id, opened.hello.runtimes)
      const entry: Entry = { row: added, status: "connected", version: opened.version, kind: opened.hello.kind }
      const notes = yield* lock.withLock(id)(fire(entry, "connect.after"))

      return {
        environment: info(entry),
        notes: [...(yield* coreNotes(added)), ...notes],
      }
    }),

    ensure,

    known,

    viewSessions,

    viewTerminals,

    listing,

    states,

    connect: Effect.fn("Environments.connect")(function* (environmentId: Environment.Id) {
      yield* known(environmentId)

      if (entries.get(environmentId)?.status !== "connected") yield* reconnect(environmentId)

      return (yield* listing).find((info) => info.environmentId === environmentId)!
    }),

    upgrade: Effect.fn("Environments.upgrade")(function* (environmentId: Environment.Id, restartAgents: boolean) {
      const { name, address } = yield* known(environmentId)
      const failed = (message: string) => Effect.fail(new EnvironmentUpgradeFailed({ message }))

      if (address.type === "ssh")
        return yield* failed(
          `${name} was added over SSH; the command vibest environment upgrade ${savedAs({ name, environmentId })} upgrades it over SSH`,
        )

      const unreached = (e: EnvironmentDown) => failed(e.message)
      const log = `upgrade.log in the vibest home of ${name} (~/.vibest by default) says what happened there`

      const theirs = yield* version(name, address).pipe(Effect.catchTag("EnvironmentDown", unreached))

      if (compareVersions(theirs, ours) > 0)
        return yield* failed(`${name} runs vibest ${theirs}, newer than ${ours} here; run vibest upgrade here`)

      if (theirs !== ours) {
        yield* upgrade(name, address, { version: ours, restartAgents }).pipe(
          Effect.catchTag("EnvironmentDown", unreached),
        )
        yield* version(name, address).pipe(
          Effect.orElseSucceed(() => undefined),
          Effect.repeat({ until: (now) => now === ours, schedule: Schedule.spaced("1 second") }),
          Effect.timeoutOrElse({
            duration: RESTARTED_TIMEOUT,
            orElse: () =>
              failed(
                `the upgrade of ${name} is not confirmed: it did not answer as vibest ${ours} within 90 seconds; ${log}`,
              ),
          }),
        )
      }

      yield* reconnect(environmentId)
      const now = (yield* listing).find((info) => info.environmentId === environmentId)!

      return now.status === "connected"
        ? now
        : yield* failed(
            `${name} runs vibest ${ours}, but the connection to it is not confirmed: it is ${now.status}${now.why === undefined ? "" : ` (${now.why})`}; ${log}`,
          )
    }),

    watchStates: Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(changes)

      const initial = Array.from(entries.values(), (entry) => ({
        environment: info(entry),
        link: entry.status === "connected" ? entry.link : undefined,
      }))

      return { initial, changes: Stream.fromSubscription(subscription) }
    }),

    remove: Effect.fn("Environments.remove")((environmentId: Environment.Id) =>
      lock.withLock(environmentId)(
        Effect.gen(function* () {
          const row = yield* known(environmentId)
          yield* stop(environmentId)
          const last = entries.get(environmentId)
          entries.delete(environmentId)

          if (!(yield* remoteStore.removeEnvironment(environmentId))) return yield* notFound(environmentId)
          yield* PubSub.publish(changes, EnvironmentChanges.Removed({ environmentId }))
          const notes = yield* fire(last ?? entryOf(row), "remove.after")
          yield* runtimes.forget(environmentId)
          noted.delete(environmentId)

          for (const key of unrepaired.keys()) if (key.startsWith(`${environmentId}\0`)) unrepaired.delete(key)

          return { environmentId, name: row.name, notes }
        }),
      ),
    ),

    link,
    usable,
    ask,
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Environments") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [
    RemoteStore.node,
    SessionStore.node,
    Link.node,
    Plugins.node,
    Runtimes.node,
    Identity.node,
    App.node,
    PlatformNode.layout,
  ],
})
