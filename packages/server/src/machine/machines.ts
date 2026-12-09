import { withHeaders } from "@vibest/client/client"
import { type PipeClient } from "@vibest/client/pipe"
import { App } from "@vibest/core/app"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Identity } from "@vibest/core/identity"
import { errorMessage, type MachineHook, type PluginNote, Plugins } from "@vibest/core/plugin"
import type { MachineRow } from "@vibest/core/remote/sql"
import { RemoteStore } from "@vibest/core/remote/store"
import { Runtimes } from "@vibest/core/runtime/registry"
import { SessionStore } from "@vibest/core/session/store"
import { type Runtime } from "@vibest/plugin/effect"
import { REMOTE_BY_USER, remoteHeaders } from "@vibest/protocol/protocol"
import { address } from "@vibest/schema/id"
import {
  AlreadyAdded,
  type ListedMachine,
  MachineFailed,
  MachineIncompatible,
  type MachineInfo,
  type MachineKind,
  type MachineState,
  MachineUnavailable,
  type OutboxItem,
  type RuntimeThere,
  type RuntimeView,
  UnknownMachine,
} from "@vibest/schema/machine"
import type { Terminal, TerminalTarget } from "@vibest/schema/terminal"
import { KeyedMutex } from "@vibest/util/keyed-mutex"
import { LayerNode } from "@vibest/util/layer-node"
import {
  Cause,
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Match,
  Option,
  Predicate,
  PubSub,
  Scope,
  Stream,
} from "effect"

import {
  EXIT_WAIT,
  exitReason,
  type Link,
  Line,
  type LineError,
  MachineDown,
  machineTransportNode,
  unrejected,
} from "./line.ts"
import { nameProblem, targetProblem } from "./ssh.ts"

export * as Machines from "./machines.ts"

const DOWN: ReadonlySet<MachineState> = new Set(["needs_login", "needs_update", "unreachable"])

const MACHINE_TIMEOUT = Duration.seconds(30)
const LOAD_TIMEOUT = Duration.seconds(3)
export const RETRY_FIRST = Duration.millis(250)
const RETRY_MAX = Duration.seconds(30)
export const LOGIN_RETRY = [Duration.minutes(2), Duration.minutes(5), Duration.minutes(10)] as const

export const REPAIR_PAUSE = Duration.seconds(30)

const cannotShow = (name: string, kind: string) =>
  `${name}'s ${kind} agents cannot be shown here; vibest read <id> reads them`

const shownKind = (here: ReadonlyArray<{ readonly id: string; readonly name?: string }>, kind: string) =>
  here.find((runtime) => runtime.id === kind)?.name ?? kind

const noteText = (note: PluginNote) => `${note.message}${note.fix === undefined ? "" : `; fix: ${note.fix}`}`

interface View {
  readonly terminals: ReadonlyMap<string, Runtime.Terminal>
  readonly as?: string | undefined
  readonly note?: string | undefined
}

const NONE: ReadonlyMap<string, Runtime.Terminal> = new Map()

const alreadyNamed = (name: string) =>
  `a machine named ${name} is already added; remove it first (vibest machine remove ${name})`

export type MachineChange = Data.TaggedEnum<{
  readonly Updated: {
    readonly machine: ListedMachine
    readonly link: Link | undefined
  }
  readonly Removed: {
    readonly name: string
  }
}>

const MachineChanges = Data.taggedEnum<MachineChange>()

type Entry = {
  readonly state: MachineState
  readonly since: number
  readonly why?: string | undefined
  readonly vibestd?: string | undefined
  readonly version?: string | undefined
  readonly kind?: MachineKind | undefined
  readonly link?: Link | undefined
}

const make = Effect.gen(function* () {
  const remoteStore = yield* RemoteStore.Service
  const sessionStore = yield* SessionStore.Service
  const self = yield* Identity.Service

  const scope = yield* Effect.scope
  const open = yield* Line.opener
  const plugins = yield* Plugins.Service
  const runtimes = yield* Runtimes.Service
  const entries = new Map<string, Entry>()
  const fibers = new Map<string, Fiber.Fiber<void>>()
  const there = new Map<string, { readonly runtimes: ReadonlyArray<RuntimeThere>; readonly at: number }>()
  const noted = new Map<string, Map<string, { readonly notes: ReadonlyArray<PluginNote>; readonly at: number }>>()
  const repairs = new Map<string, { readonly at: number; readonly note: string }>()
  const lock = yield* KeyedMutex.make<string>()
  const changes = yield* PubSub.unbounded<MachineChange>()

  const heard = (name: string, runtimes: ReadonlyArray<RuntimeThere> | undefined) =>
    Effect.map(Clock.currentTimeMillis, (at) => void there.set(name, { runtimes: runtimes ?? [], at }))

  const fire = (row: MachineRow, hook: MachineHook, runtime?: string) =>
    Effect.gen(function* () {
      const fired = yield* plugins.machine(
        hook,
        { name: row.name, target: row.target, vibestd: row.remoteId, runtimes: there.get(row.name)?.runtimes ?? [] },
        runtime,
      )

      if (hook === "connect") {
        const at = yield* Clock.currentTimeMillis
        const kept = noted.get(row.name) ?? new Map()

        for (const plugin of fired.plugins) {
          const notes = fired.notes.filter((note) => note.plugin === plugin)

          if (notes.length === 0) kept.delete(plugin)
          else kept.set(plugin, { notes, at })
        }

        noted.set(row.name, kept)
      }

      return fired.notes
    })

  const coreNotes = (name: string) =>
    Effect.map(runtimes.all, (here) =>
      (there.get(name)?.runtimes ?? [])
        .filter((r) => !here.some((h) => h.id === r.kind && h.locate !== undefined))
        .map((r): PluginNote => ({ message: cannotShow(name, shownKind(here, r.kind)) })),
    )

  const ensure = Effect.fn("Machines.ensure")(
    (name: string, kind: string, sessions: ReadonlyMap<string, TerminalTarget>, always = false) =>
      lock.withLock(name)(
        Effect.gen(function* (): Effect.fn.Return<View> {
          const row = yield* remoteStore.machineNamed(name)
          const here = yield* runtimes.all
          const locate = here.find((r) => r.id === kind)?.locate
          const label = shownKind(here, kind)

          if (row === undefined || locate === undefined) return { terminals: NONE, note: cannotShow(name, label) }
          const seen = there.get(name)
          const reported = seen?.runtimes.find((r) => r.kind === kind)

          if (reported?.link === undefined)
            return {
              terminals: NONE,
              note:
                seen === undefined
                  ? `${name} has not answered since vibestd started`
                  : reported === undefined
                    ? `${name} has no ${kind} runtime`
                    : `${kind} on ${name} is ${reported.status}${reported.reason ? ` (${reported.reason})` : ""}`,
            }

          const look = locate({ id: name, target: row.target, link: reported.link }, sessions).pipe(
            Effect.catchCause((cause) =>
              Effect.succeed({
                missing: false,
                terminals: NONE,
                note: `${kind} here could not look for ${name}: ${errorMessage(cause)}`,
              }),
            ),
          )

          const first = yield* look

          if (!first.missing) return first
          const key = `${name}\0${kind}`
          const last = repairs.get(key)

          if (
            !always &&
            last !== undefined &&
            (yield* Clock.currentTimeMillis) - last.at < Duration.toMillis(REPAIR_PAUSE)
          )
            return { terminals: NONE, note: last.note }
          const notes = yield* fire(row, "connect", kind)
          const again = yield* look

          if (!again.missing) {
            repairs.delete(key)

            return again
          }

          const note = again.note ?? (notes.map(noteText).join("; ") || `${name}'s agents are not in ${label} here`)
          repairs.set(key, { at: yield* Clock.currentTimeMillis, note })

          return { terminals: NONE, note }
        }),
      ),
  )

  const listedMachine = (
    name: string,
    entry: {
      readonly state: MachineState
      readonly since: number
      readonly why?: string | undefined
      readonly kind?: MachineKind | undefined
    },
  ): ListedMachine => ({
    name,
    state: entry.state,
    since: entry.since,
    ...(entry.why !== undefined && entry.state !== "connected" && { why: entry.why }),
    ...(entry.kind !== undefined && { kind: entry.kind }),
  })

  const set = (name: string, entry: Omit<Entry, "since">) =>
    Effect.gen(function* () {
      const before = entries.get(name)
      const now = yield* Clock.currentTimeMillis
      const stillDown = before !== undefined && DOWN.has(before.state) && DOWN.has(entry.state)
      const updated: Entry = { ...entry, since: stillDown ? before.since : now }
      entries.set(name, updated)

      if (before?.state !== entry.state || before.why !== entry.why)
        yield* Effect.logInfo(`machine ${name}: ${entry.state}${entry.why ? ` (${entry.why})` : ""}`)

      yield* PubSub.publish(
        changes,
        MachineChanges.Updated({
          machine: listedMachine(name, updated),
          link: updated.state === "connected" ? updated.link : undefined,
        }),
      )
    })

  const ack = (link: Link, id: string) =>
    withHeaders(link.client["server.remote"]["remote.ack"]({ payload: { ids: [id] } }), remoteHeaders(self.id))

  const receive = (row: MachineRow, link: Link, item: OutboxItem) =>
    Effect.gen(function* () {
      const name = (yield* remoteStore.nameForRemote(row.remoteId)) ?? row.name
      const sender = item.session
      const content = `${item.content}${item.cut ? `… (full text: vibest result ${address(name, sender)})` : ""}`
      const from = { machine: name, ...(item.from ?? { session: item.session }) }

      const outcome = yield* remoteStore.receiveRemoteItem({
        id: item.id,
        remoteId: row.remoteId,
        recipient: item.recipient,
        kind: item.kind,
        sender,
        from,
        content,
      })

      if (outcome === "unknown")
        yield* Effect.logWarning(
          `${name}: dropped a ${item.kind} for session ${item.recipient}, which this vibestd does not have`,
        )

      if (outcome === "ungranted") {
        yield* Effect.logWarning(
          `${name}: dropped a ${item.kind} from ${sender} for session ${item.recipient}, which has no link to ${name}`,
        )

        if (item.kind === "send")
          yield* askLink(
            link,
            "session.send",
            (client) =>
              client["server.session"]["session.send"]({
                params: { id: sender },
                payload: {
                  message: `Your message to ${item.recipient} was not delivered: no link from ${sender} to ${item.recipient}; link them with vibest session link\n\n${item.content}`,
                  from: { session: item.recipient },
                },
              }),
            (yield* sessionStore.projectOfSession(item.recipient)) ?? "",
            REMOTE_BY_USER,
          ).pipe(
            Effect.catch((e) =>
              Effect.logWarning(`${name}: could not tell ${sender} that its message was not delivered: ${e.message}`),
            ),
          )
      }

      yield* ack(link, item.id)
    })

  type First = {
    readonly row: MachineRow
    readonly opened: Line.Opened
    readonly scope: Scope.Closeable
  }

  const connection = (row: MachineRow, first: First | undefined) =>
    Effect.gen(function* () {
      if (first !== undefined) yield* Effect.addFinalizer(() => Scope.close(first.scope, Exit.void))
      const opened = first?.opened ?? (yield* open(row.name, row.target))

      if (opened.hello.id !== row.remoteId)
        return yield* new MachineDown({
          message: `a different vibestd answers there (${opened.hello.id.slice(0, 8)})`,
          stop: "different",
        })
      yield* remoteStore.machineConnected(row.name)
      yield* heard(row.name, opened.hello.runtimes)
      yield* set(row.name, {
        state: "connected",
        vibestd: opened.hello.name,
        version: opened.version,
        kind: opened.hello.kind,
        link: opened.link,
      })

      if (first === undefined) yield* Effect.forkScoped(lock.withLock(row.name)(fire(row, "connect")))
      const link = opened.link

      const outbox = Stream.unwrap(
        withHeaders(link.client["server.remote"]["remote.outbox"](), remoteHeaders(self.id)),
      ).pipe(
        Stream.runForEach((item) => receive(row, link, item)),
        Effect.matchCauseEffect({
          onSuccess: () => Effect.succeed(`${row.name} closed the connection`),
          onFailure: (cause) =>
            Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.succeed(`${row.name} stopped answering`),
        }),
      )

      const reason = yield* link.exited.pipe(
        Effect.map((exit) => exitReason(row.name, exit)),
        Effect.raceFirst(
          outbox.pipe(
            Effect.flatMap((fallback) =>
              link.exited.pipe(
                Effect.timeoutOption(EXIT_WAIT),
                Effect.map((exit) =>
                  Option.match(exit, { onNone: () => fallback, onSome: (e) => exitReason(row.name, e) }),
                ),
              ),
            ),
          ),
        ),
      )

      return yield* new MachineDown({ message: reason, held: true })
    }).pipe(Effect.scoped)

  const supervise = (name: string, first: First | undefined) =>
    Effect.gen(function* () {
      let given = first
      let backoff = RETRY_FIRST
      let logins = 0
      yield* set(name, { state: "connecting", kind: entries.get(name)?.kind })

      for (;;) {
        const row = given?.row ?? (yield* remoteStore.machineNamed(name))

        if (row === undefined) return
        const down = yield* connection(row, given).pipe(Effect.flip)
        given = undefined
        const kind = entries.get(name)?.kind

        if (down.held === true) {
          backoff = RETRY_FIRST
          logins = 0
          yield* set(name, { state: "connecting", kind })
          continue
        }

        if (down.stop === "login") {
          yield* set(name, { state: "needs_login", why: down.message, kind })
          yield* Effect.sleep(LOGIN_RETRY[Math.min(logins++, LOGIN_RETRY.length - 1)]!)
          continue
        }

        yield* set(name, {
          state: down.stop === "mismatch" ? "needs_update" : "unreachable",
          why: down.message,
          kind: down.stop === "different" ? undefined : kind,
        })
        yield* Effect.sleep(backoff)
        backoff = Duration.min(Duration.times(backoff, 2), RETRY_MAX)
      }
    })

  const stop = (name: string) =>
    Effect.suspend(() => {
      const running = fibers.get(name)

      return running === undefined || !fibers.delete(name) ? Effect.void : Fiber.interrupt(running)
    })

  const start = (name: string, first?: First) =>
    Effect.gen(function* () {
      yield* stop(name)
      fibers.set(name, yield* Effect.forkIn(supervise(name, first), scope, { startImmediately: true }))
    })

  yield* runtimes.added.pipe(
    Stream.runForEach((started) =>
      Effect.flatMap(remoteStore.machines, (rows) =>
        Effect.forEach(
          rows.filter((row) => entries.get(row.name)?.state === "connected"),
          (row) => Effect.forEach(started, (runtime) => lock.withLock(row.name)(fire(row, "connect", runtime))),
          { concurrency: "unbounded", discard: true },
        ),
      ),
    ),
    Effect.forkIn(scope, { startImmediately: true }),
  )

  for (const row of yield* remoteStore.machines) yield* start(row.name)

  const failed = (message: string) => new MachineFailed({ message })

  const unavailable = (name: string, entry: Entry | undefined) =>
    entry?.state === "needs_update"
      ? new MachineIncompatible({ machine: name, message: entry.why ?? `${name} runs another vibest generation` })
      : new MachineUnavailable({
          machine: name,
          state: entry?.state ?? "connecting",
          message:
            entry === undefined || entry.state === "connecting"
              ? `still connecting to ${name}; try again in a moment`
              : entry.state === "needs_login"
                ? `${name} needs a login typed by a person; in a terminal: vibest machine login ${name}`
                : `${name} is unreachable: ${entry.why ?? "the connection failed"}; vibest machine ls shows when it comes back`,
        })

  const states = Effect.map(remoteStore.machines, (rows) =>
    rows.map((row) => {
      const entry = entries.get(row.name) ?? { state: "connecting" as const, since: row.connectedAt }
      const connected = entry.state === "connected"

      const info: MachineInfo = {
        ...listedMachine(row.name, entry),
        target: row.target,
        id: row.remoteId,
        connectedAt: row.connectedAt,
        ...(connected && entry.vibestd !== undefined && { vibestd: entry.vibestd }),
        ...(connected && entry.version !== undefined && { version: entry.version }),
      }

      return info
    }),
  )

  const listing = Effect.flatMap(states, (rows) =>
    Effect.forEach(
      rows,
      (info) =>
        Effect.gen(function* () {
          const seen = there.get(info.name)

          const views = yield* Effect.forEach(
            seen?.runtimes ?? [],
            (r) =>
              (info.state === "connected"
                ? ensure(info.name, r.kind, new Map())
                : Effect.succeed<View>({ terminals: NONE, note: `${info.name} is ${info.state}` })
              ).pipe(
                Effect.map((view): RuntimeView => ({
                  kind: r.kind,
                  status: r.status,
                  ...(r.reason !== undefined && { reason: r.reason }),
                  here: {
                    visible: view.note === undefined,
                    ...(view.as !== undefined && { as: view.as }),
                    ...(view.note !== undefined && { note: view.note }),
                  },
                })),
              ),
            { concurrency: "unbounded" },
          )

          const notes = [...(noted.get(info.name)?.values() ?? [])].flatMap((kept) =>
            kept.notes.map((note) => ({ ...note, at: kept.at })),
          )

          return {
            ...info,
            runtimes: views,
            ...(seen !== undefined && { runtimesAt: seen.at }),
            notes,
          } satisfies MachineInfo
        }),
      { concurrency: "unbounded" },
    ),
  )

  const viewSessions = <
    R extends { readonly id: string; readonly runtime: string; readonly terminal: Terminal | null },
  >(
    name: string,
    rows: ReadonlyArray<R>,
  ) =>
    Effect.gen(function* () {
      const shown = rows.filter((row) => row.terminal !== null)
      const kinds = [...new Set(shown.map((row) => row.terminal!.runtime))]

      const views = new Map(
        yield* Effect.forEach(
          kinds,
          (kind) =>
            ensure(
              name,
              kind,
              new Map(
                shown.flatMap((row) =>
                  row.terminal !== null && row.terminal.runtime === kind
                    ? [[row.id, row.terminal.target] as const]
                    : [],
                ),
              ),
            ).pipe(Effect.map((found) => [kind, found] as const)),
          { concurrency: "unbounded" },
        ),
      )

      return rows.map((row): R => {
        const found = row.terminal === null ? undefined : views.get(row.terminal.runtime)
        const target = found?.terminals.get(row.id)

        return {
          ...row,
          machine: name,
          terminal:
            row.terminal === null
              ? null
              : target !== undefined
                ? { runtime: row.terminal.runtime, target }
                : { runtime: row.terminal.runtime, machine: name, target: row.terminal.target },
          ...(target === undefined && found?.note !== undefined && { view: found.note }),
        }
      })
    })

  const offers = (link: Link, op: string) =>
    link.offered.has(op)
      ? Effect.succeed(link)
      : Effect.fail(
          new MachineIncompatible({
            machine: link.name,
            message: `${link.name} runs vibest ${link.version}, which has no ${op}; ${link.advice}`,
          }),
        )

  const askLink = <A, E>(
    link: Link,
    op: string,
    f: (client: PipeClient) => Effect.Effect<A, E | LineError>,
    project?: string,
    by?: string,
  ) =>
    Effect.flatMap(offers(link, op), (found) =>
      found.call(withHeaders(f(found.client), remoteHeaders(self.id, project, by))),
    ).pipe(Effect.mapError(unrejected))

  const known = Effect.fn("Machines.known")(function* (name: string) {
    const row = yield* remoteStore.machineNamed(name)

    if (row === undefined)
      return yield* UnknownMachine.of({
        machine: name,
        machines: (yield* remoteStore.machines).map((machine) => machine.name),
      })

    return row
  })

  const settled = (name: string, changed: PubSub.Subscription<MachineChange>) =>
    Stream.fromSubscription(changed).pipe(
      Stream.filter(
        (c) => Predicate.isTagged(c, "Updated") && c.machine.name === name && c.machine.state !== "connecting",
      ),
      Stream.runHead,
      Effect.timeoutOption(MACHINE_TIMEOUT),
    )

  const dialing = (name: string) => {
    const entry = entries.get(name)

    return entry === undefined || entry.state === "connecting"
  }

  const link = Effect.fn("Machines.link")(function* (name: string) {
    yield* known(name)

    if (dialing(name))
      yield* Effect.scoped(
        Effect.flatMap(PubSub.subscribe(changes), (changed) => (dialing(name) ? settled(name, changed) : Effect.void)),
      )
    const entry = entries.get(name)

    if (entry?.state === "connected" && entry.link !== undefined) return entry.link

    return yield* unavailable(name, entry)
  })

  const usable = (name: string, op: string) => Effect.flatMap(link(name), (found) => offers(found, op))

  const ask = <A, E>(
    name: string,
    op: string,
    f: (client: PipeClient) => Effect.Effect<A, E | LineError>,
    options: { readonly project?: string; readonly by?: string } = {},
  ) => Effect.flatMap(link(name), (found) => askLink(found, op, f, options.project, options.by))

  return {
    add: Effect.fn("Machines.add")(function* (name: string, target: string) {
      const problem = nameProblem(name) ?? targetProblem(target)

      if (problem !== undefined) return yield* failed(problem)

      if ((yield* remoteStore.machineNamed(name)) !== undefined) return yield* failed(alreadyNamed(name))
      const pipe = yield* Scope.make()

      const opened = yield* open(name, target, false).pipe(
        Scope.provide(pipe),
        Effect.timeoutOrElse({
          duration: MACHINE_TIMEOUT,
          orElse: () => Effect.fail(new MachineDown({ message: `${name} did not answer in 30 s` })),
        }),
        Effect.mapError((e) =>
          Match.value(e.stop).pipe(
            Match.when("mismatch", () => new MachineIncompatible({ machine: name, message: e.message })),
            Match.when(
              "login",
              () =>
                new MachineUnavailable({
                  machine: name,
                  state: "needs_login",
                  message: `${e.message}; set up a key or an agent so that ssh ${target} logs in without a prompt, then add it again`,
                }),
            ),
            Match.orElse(() => new MachineUnavailable({ machine: name, state: "unreachable", message: e.message })),
          ),
        ),
        Effect.onError(() => Scope.close(pipe, Exit.void)),
      )

      const id = opened.hello.id
      const added = id === self.id ? undefined : yield* remoteStore.addMachine({ name, target, remoteId: id })

      if (added === undefined) {
        yield* Scope.close(pipe, Exit.void)

        if (id === self.id) return yield* failed(`${name} is this vibestd`)
        const same = yield* remoteStore.machineWithRemote(id)

        if (same !== undefined) return yield* new AlreadyAdded({ machine: same.name, id })

        return yield* failed(alreadyNamed(name))
      }

      yield* start(name, { row: added, opened, scope: pipe })
      yield* heard(name, opened.hello.runtimes)
      const notes = yield* lock.withLock(name)(fire(added, "connect"))

      return {
        name,
        id,
        vibestd: opened.hello.name,
        version: opened.version,
        ...(opened.hello.kind !== undefined && { kind: opened.hello.kind }),
        notes: [...(yield* coreNotes(name)), ...notes],
      }
    }),

    ensure,

    known,

    viewSessions,

    listing,

    states,

    connect: Effect.fn("Machines.connect")(function* (name: string) {
      const rows = yield* remoteStore.machines

      if (!rows.some((row) => row.name === name))
        return yield* UnknownMachine.of({ machine: name, machines: rows.map((row) => row.name) })

      if (entries.get(name)?.state !== "connected") {
        const changed = yield* PubSub.subscribe(changes)
        yield* lock.withLock(name)(start(name))
        yield* settled(name, changed)
      }

      return (yield* listing).find((info) => info.name === name)!
    }, Effect.scoped),

    watchStates: Effect.gen(function* () {
      const subscription = yield* PubSub.subscribe(changes)

      const initial = Array.from(entries.entries(), ([name, entry]) => ({
        machine: listedMachine(name, entry),
        link: entry.state === "connected" ? entry.link : undefined,
      }))

      return { initial, changes: Stream.fromSubscription(subscription) }
    }),

    remove: Effect.fn("Machines.remove")(function* (name: string) {
      const row = yield* remoteStore.machineNamed(name)
      yield* lock.withLock(name)(stop(name))
      entries.delete(name)

      if (row === undefined || !(yield* remoteStore.removeMachine(name)))
        return yield* UnknownMachine.of({
          machine: name,
          machines: (yield* remoteStore.machines).map((row) => row.name),
        })
      yield* PubSub.publish(changes, MachineChanges.Removed({ name }))
      const notes = yield* lock.withLock(name)(fire(row, "remove"))
      there.delete(name)
      noted.delete(name)

      for (const key of repairs.keys()) if (key.startsWith(`${name}\0`)) repairs.delete(key)

      return { notes }
    }),

    reading: Effect.fn("Machines.reading")(function* (name: string) {
      return yield* link(name).pipe(
        Effect.flatMap((found) =>
          askLink(found, "machine.load", (client) => client["server.machine"]["machine.load"]({ query: {} })),
        ),
        Effect.catchTag("NoSuchSession", (e) =>
          Effect.fail(new MachineUnavailable({ machine: name, state: "connected", message: e.message })),
        ),
        Effect.timeoutOrElse({
          duration: LOAD_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new MachineUnavailable({ machine: name, state: "connected", message: `${name} did not answer in 3 s` }),
            ),
        }),
      )
    }),

    link,
    usable,
    ask,
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Machines") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [
    RemoteStore.node,
    SessionStore.node,
    machineTransportNode,
    Plugins.node,
    Runtimes.node,
    Identity.node,
    App.node,
    PlatformNode.layout,
  ],
})
