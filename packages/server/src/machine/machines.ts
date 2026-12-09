import { withHeaders } from "@vibest/client/client"
import { connectPipe, type PipeClient } from "@vibest/client/pipe"
import { App } from "@vibest/core/app"
import { RemotePort } from "@vibest/core/dispatch/remote-port"
import { Identity } from "@vibest/core/identity"
import { errorMessage, type MachineHook, type PluginNote, Plugins } from "@vibest/core/plugin"
import type { MachineRow } from "@vibest/core/remote/sql"
import { RemoteStore } from "@vibest/core/remote/store"
import { Runtimes } from "@vibest/core/runtime/registry"
import { type Runtime } from "@vibest/plugin/effect"
import { Host } from "@vibest/plugin/host"
import type { ServerStopping, InvalidCaller, InvalidRequestError, ProtocolRejected } from "@vibest/protocol/errors"
import { GENERATION, remoteHeaders } from "@vibest/protocol/protocol"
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
  Schedule,
  Schema,
  Scope,
  Stream,
} from "effect"
import type * as Sse from "effect/encoding/Sse"
import type { HttpClientError } from "effect/http"
import type * as Socket from "effect/socket/Socket"

import { advice, nameProblem, sshArgv, targetProblem } from "./ssh.ts"

export * as Machines from "./machines.ts"

type PipeExit = { readonly code: number | undefined; readonly stderr: string }

interface Pipe {
  readonly socket: Socket.Socket
  readonly exited: Effect.Effect<PipeExit>
}

export class MachineTransport extends Context.Service<
  MachineTransport,
  (argv: ReadonlyArray<string>) => Effect.Effect<Pipe, Error, Scope.Scope>
>()("vibest/MachineTransport") {}

export const machineTransportNode = LayerNode.unbound(MachineTransport)

const ADD_TIMEOUT = Duration.seconds(30)
const LOAD_TIMEOUT = Duration.seconds(3)
export const RETRY_FIRST = Duration.millis(500)
const RETRY_MAX = Duration.seconds(120)
const RETRY_RESET = Duration.seconds(60)
const BACKOFF = Host.reconnectSchedule({ first: RETRY_FIRST, max: RETRY_MAX })

export const RETRY = Schedule.fromStep(
  Effect.map(Schedule.toStep(BACKOFF), (initial) => {
    let step = initial

    return (now: number, steadyLinkLost: boolean) =>
      steadyLinkLost
        ? Effect.flatMap(Schedule.toStep(BACKOFF), (fresh) => {
            step = fresh

            return fresh(now, steadyLinkLost)
          })
        : step(now, steadyLinkLost)
  }),
)

const EXIT_WAIT = Duration.seconds(1)
export const REPAIR_PAUSE = Duration.seconds(30)

const cannotShow = (name: string, kind: string) =>
  `${name}'s ${kind} agents cannot be shown here; vibest peek <id> reads them`

const shownKind = (here: ReadonlyArray<{ readonly id: string; readonly name?: string }>, kind: string) =>
  here.find((runtime) => runtime.id === kind)?.name ?? kind

const noteText = (note: PluginNote) => `${note.message}${note.fix === undefined ? "" : `; fix: ${note.fix}`}`

interface View {
  readonly terminals: ReadonlyMap<string, Runtime.Terminal>
  readonly as?: string | undefined
  readonly note?: string | undefined
}

const NONE: ReadonlyMap<string, Runtime.Terminal> = new Map()

const LINE_CALLS = ["remote.hello", "remote.outbox", "remote.ack"]

class MachineDown extends Schema.TaggedError<MachineDown>()("MachineDown", {
  message: Schema.String,
  stop: Schema.optional(Schema.Literals(["mismatch", "different"])),
  answered: Schema.optional(Schema.String),
}) {}

const differentMessage = (name: string, answered: string) =>
  `${name} now answers as a different vibestd (${answered.slice(0, 8)}): its database was replaced or the target points elsewhere; remove the machine and add it again`

const exitReason = (name: string, exit: PipeExit) => {
  if (exit.code === 127) return `vibest is not installed on ${name}`
  const last = exit.stderr.trim().split("\n").at(-1)?.trim()

  return last || `ssh exited ${exit.code ?? "on a signal"}`
}

type LineError =
  | HttpClientError.HttpClientError
  | Schema.SchemaError
  | Sse.Retry
  | Sse.SseError
  | InvalidRequestError
  | ProtocolRejected
  | ServerStopping
  | InvalidCaller
  | MachineDown

const LINE_TAGS: Record<LineError["_tag"], true> = {
  HttpClientError: true,
  SchemaError: true,
  Retry: true,
  SseError: true,
  InvalidRequestError: true,
  ProtocolRejected: true,
  ServerStopping: true,
  InvalidCaller: true,
  MachineDown: true,
}

export class MachineRejected extends Data.TaggedError("MachineRejected")<{
  readonly machine: string
  readonly message: string
  readonly defect: boolean
}> {}

export const unrejected = <E>(e: E | MachineRejected): E | MachineUnavailable =>
  e instanceof MachineRejected ? new MachineUnavailable({ machine: e.machine, message: e.message }) : e

const isLineError = (e: unknown): e is LineError =>
  Predicate.hasProperty(e, "_tag") && Predicate.isString(e._tag) && Object.hasOwn(LINE_TAGS, e._tag)

const alreadyNamed = (name: string) =>
  `a machine named ${name} is already added; remove it first (vibest machine remove ${name})`

export interface Link {
  readonly client: PipeClient
  readonly call: <A, E>(
    effect: Effect.Effect<A, E | LineError>,
  ) => Effect.Effect<A, Exclude<E, LineError> | MachineUnavailable | MachineIncompatible | MachineRejected>
  readonly stream: <A, E>(
    stream: Stream.Stream<A, E | LineError>,
  ) => Stream.Stream<A, Exclude<E, LineError> | MachineUnavailable | MachineIncompatible>
  readonly exited: Effect.Effect<PipeExit>
  readonly name: string
  readonly offered: ReadonlySet<string>
  readonly version: string
  readonly advice: string
}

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
  readonly stop?: "mismatch" | "different" | undefined
  readonly reason?: string | undefined
  readonly vibestd?: string | undefined
  readonly version?: string | undefined
  readonly kind?: MachineKind | undefined
  readonly link?: Link | undefined
}

const make = Effect.gen(function* () {
  const remoteStore = yield* RemoteStore.Service
  const remotePort = yield* RemotePort.Service
  const self = yield* Identity.Service
  const { version: here } = yield* App.Service

  const transport = yield* MachineTransport
  const scope = yield* Effect.scope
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
      readonly reason?: string | undefined
      readonly kind?: MachineKind | undefined
    },
  ): ListedMachine => ({
    name,
    state: entry.state,
    since: entry.since,
    ...(entry.reason !== undefined && entry.state !== "connected" && { reason: entry.reason }),
    ...(entry.kind !== undefined && { kind: entry.kind }),
  })

  const set = (name: string, entry: Omit<Entry, "since">) =>
    Effect.gen(function* () {
      const before = entries.get(name)
      const since = yield* Clock.currentTimeMillis
      const updated: Entry = { ...entry, since }
      entries.set(name, updated)

      if (before?.state !== entry.state || before.reason !== entry.reason)
        yield* Effect.logInfo(`machine ${name}: ${entry.state}${entry.reason ? ` (${entry.reason})` : ""}`)

      yield* PubSub.publish(
        changes,
        MachineChanges.Updated({
          machine: listedMachine(name, updated),
          link: updated.state === "connected" ? updated.link : undefined,
        }),
      )
    })

  const open = (name: string, target: string, saved = true) =>
    Effect.gen(function* () {
      const pipe = yield* transport(sshArgv(target)).pipe(
        Effect.mapError((e) => new MachineDown({ message: `cannot run ssh: ${e.message}` })),
      )

      const ended = pipe.exited.pipe(Effect.map((exit) => exitReason(name, exit)))

      const down = (cause: unknown) =>
        ended.pipe(
          Effect.timeoutOption(EXIT_WAIT),
          Effect.map((reason) =>
            Option.getOrElse(reason, () =>
              cause instanceof Error && cause.message !== "" ? cause.message : `the connection to ${name} failed`,
            ),
          ),
        )

      const unavailable = (message: string) => Effect.fail(new MachineUnavailable({ machine: name, message }))

      const rejected = (message: string) =>
        Effect.fail(
          new MachineRejected({
            machine: name,
            message: `${name} rejected it: ${message}; when ${name} runs another vibest release, updating one side (vibest update) may help`,
            defect: false,
          }),
        )

      const kept = (message: string) => Effect.fail(new MachineRejected({ machine: name, message, defect: true }))

      const unread = (message: string) =>
        kept(`${name} answered and this vibestd could not read the answer (${message}); it may have arrived`)

      const answered = (e: HttpClientError.HttpClientError, status: number) =>
        status >= 500
          ? kept(`${name} failed on it (${e.message}); its vibestd log says why`)
          : status >= 400
            ? rejected(e.message)
            : unread(e.message)

      const recover =
        (lost: (reason: string) => string) =>
        (e: LineError): Effect.Effect<never, MachineUnavailable | MachineIncompatible | MachineRejected> =>
          Match.value(e).pipe(
            Match.tagsExhaustive({
              HttpClientError: (e) =>
                e.response === undefined
                  ? Effect.flatMap(down(e), (reason) => unavailable(lost(reason)))
                  : answered(e, e.response.status),
              SchemaError: (e) => unread(e.message),
              Retry: (e) => Effect.flatMap(down(e), (reason) => unavailable(lost(reason))),
              SseError: (e) => Effect.flatMap(down(e), (reason) => unavailable(lost(reason))),
              InvalidRequestError: (e) => rejected(e.message),
              MachineDown: (e) => unavailable(lost(e.message)),
              ProtocolRejected: (e) =>
                Effect.fail(new MachineIncompatible({ machine: name, message: `${name}: ${e.message}` })),
              ServerStopping: (e) => unavailable(`${name}: ${e.message}`),
              InvalidCaller: (e) => unavailable(`${name}: ${e.message}`),
            }),
          )

      const gone = Effect.flatMap(ended, (reason) => Effect.fail(new MachineDown({ message: reason })))

      const line =
        (lost: (reason: string) => string) =>
        <A, E>(effect: Effect.Effect<A, E | LineError>) =>
          Effect.catchIf(Effect.raceFirst(effect, gone), isLineError, recover(lost))

      const stream = <A, E>(s: Stream.Stream<A, E | LineError>) =>
        s.pipe(
          Stream.interruptWhen(gone),
          Stream.catchIf(isLineError, (e) =>
            Stream.fromEffect(
              recover(
                (reason) =>
                  `lost the line to ${name} during the call (${reason}); it may have happened there; check, then retry`,
              )(e).pipe(Effect.mapError(unrejected)),
            ),
          ),
        )

      const call = line(
        (reason) =>
          `lost the line to ${name} during the call (${reason}); it may have happened there; check, then retry`,
      )

      const opening = line((reason) => reason)

      const client = yield* Effect.raceFirst(connectPipe(pipe.socket), gone).pipe(
        Effect.catch((e) => {
          if (Predicate.isTagged(e, "MachineDown")) return Effect.fail(e)

          if (Predicate.isTagged(e, "PipeIncompatible") && !e.message.startsWith("pipe closed"))
            return Effect.fail(
              new MachineDown({
                message: `${name} ${e.message}; check its shell startup files: nothing may print to stdout before vibest connect`,
              }),
            )

          return Effect.flatMap(down(e), (reason) => Effect.fail(new MachineDown({ message: reason })))
        }),
      )

      const failed = (e: { readonly message: string }) => new MachineDown({ message: e.message })
      const ping = yield* opening(client["server.server"]["server.ping"]()).pipe(Effect.mapError(failed))

      if (ping.generation !== GENERATION)
        return yield* new MachineDown({
          message: `${name} runs vibest ${ping.version} (generation ${ping.generation ?? "none"}, this machine ${GENERATION}); ${advice(name, ping.version, here, saved)}`,
          stop: "mismatch",
        })

      const offered = new Set(ping.remote)
      const lacking = LINE_CALLS.find((op) => !offered.has(op))

      if (lacking !== undefined)
        return yield* new MachineDown({
          message: `${name} runs vibest ${ping.version}, which has no ${lacking}; ${advice(name, ping.version, here, saved)}`,
          stop: "mismatch",
        })

      const hello = yield* opening(
        withHeaders(
          client["server.remote"]["remote.hello"]({ payload: { id: self.id, name: self.name, callsMe: name } }),
          remoteHeaders(self.id),
        ),
      ).pipe(Effect.mapError(failed))

      return {
        hello,
        version: ping.version,
        link: {
          client,
          call,
          stream,
          exited: pipe.exited,
          name,
          offered,
          version: ping.version,
          advice: advice(name, ping.version, here, saved),
        } satisfies Link,
      }
    })

  const ack = (link: Link, id: string) =>
    withHeaders(link.client["server.remote"]["remote.ack"]({ payload: { ids: [id] } }), remoteHeaders(self.id))

  const receive = (row: MachineRow, link: Link, item: OutboxItem) =>
    Effect.gen(function* () {
      const name = (yield* remoteStore.nameForRemote(row.remoteId)) ?? row.name
      const sender = item.session
      const content = `${item.content}${item.cut ? `… (full text: vibest result ${sender})` : ""}`
      const from = { machine: name, ...(item.from ?? { session: item.session }) }
      const sep = item.recipient.indexOf(":")

      if (sep > 0) {
        const settled = yield* remotePort.relay({
          id: item.id,
          remote: item.recipient.slice(0, sep),
          session: item.recipient.slice(sep + 1),
          content,
          from,
        })

        if (settled) yield* ack(link, item.id)

        return
      }

      const outcome = yield* remoteStore.receiveRemoteItem({
        id: item.id,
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
      yield* ack(link, item.id)
    })

  type First = {
    readonly row: MachineRow
    readonly opened: Effect.Success<ReturnType<typeof open>>
    readonly scope: Scope.Closeable
  }

  const connection = (row: MachineRow, first: First | undefined) =>
    Effect.gen(function* () {
      if (first !== undefined) yield* Effect.addFinalizer(() => Scope.close(first.scope, Exit.void))
      const previous = entries.get(row.name)
      yield* set(row.name, { state: "connecting", reason: previous?.reason, kind: previous?.kind })
      const opened = first?.opened ?? (yield* open(row.name, row.target))

      if (opened.hello.id !== row.remoteId)
        return yield* new MachineDown({
          message: differentMessage(row.name, opened.hello.id),
          stop: "different",
          answered: opened.hello.id,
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

      return yield* new MachineDown({ message: reason })
    }).pipe(Effect.scoped)

  const supervise = (name: string, first: First | undefined): Effect.Effect<void> => {
    let given = first

    return Effect.gen(function* () {
      const row = given?.row ?? (yield* remoteStore.machineNamed(name))

      if (row === undefined) return
      const down = yield* connection(row, given).pipe(Effect.flip)
      given = undefined

      const was = entries.get(name)

      if (down.stop !== undefined) {
        yield* set(name, {
          state: down.stop === "different" ? "different" : "incompatible",
          reason: down.message,
          stop: down.stop,
          ...(down.stop !== "different" && was?.kind !== undefined && { kind: was.kind }),
        })

        if (down.stop === "different") return

        return yield* Effect.fail(false)
      }

      const now = yield* Clock.currentTimeMillis
      const steadyLinkLost = was?.state === "connected" && now - was.since >= Duration.toMillis(RETRY_RESET)

      yield* set(name, { state: "unreachable", reason: down.message, kind: was?.kind })

      return yield* Effect.fail(steadyLinkLost)
    }).pipe(Effect.retry(RETRY), Effect.orDie)
  }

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
    entry?.stop === "mismatch"
      ? new MachineIncompatible({ machine: name, message: entry.reason ?? `${name} runs another protocol` })
      : new MachineUnavailable({
          machine: name,
          message:
            entry === undefined || entry.state === "connecting"
              ? `still connecting to ${name}`
              : `${name} is ${entry.state}${entry.reason ? `: ${entry.reason}` : ""}`,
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

      return { info, link: connected ? entry.link : undefined }
    }),
  )

  const listing = Effect.flatMap(states, (rows) =>
    Effect.forEach(
      rows,
      ({ info }) =>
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
    const entry = entries.get(name)

    if (entry?.state === "different") return yield* unavailable(name, entry)

    return row
  })

  const link = Effect.fn("Machines.link")(function* (name: string) {
    yield* known(name)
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

  const answer = <A, E>(
    name: string,
    op: string,
    f: (client: PipeClient) => Effect.Effect<A, E | LineError>,
    options: { readonly project?: string; readonly by?: string } = {},
  ) =>
    Effect.flatMap(usable(name, op), (found) =>
      found.call(withHeaders(f(found.client), remoteHeaders(self.id, options.project, options.by))),
    )

  return {
    add: Effect.fn("Machines.add")(function* (name: string, target: string) {
      const problem = nameProblem(name) ?? targetProblem(target)

      if (problem !== undefined) return yield* failed(problem)

      if ((yield* remoteStore.machineNamed(name)) !== undefined) return yield* failed(alreadyNamed(name))
      const pipe = yield* Scope.make()

      const opened = yield* open(name, target, false).pipe(
        Scope.provide(pipe),
        Effect.timeoutOrElse({
          duration: ADD_TIMEOUT,
          orElse: () => Effect.fail(new MachineDown({ message: `${name} did not answer in 30 s` })),
        }),
        Effect.mapError((e) =>
          e.stop === "mismatch" ? new MachineIncompatible({ machine: name, message: e.message }) : failed(e.message),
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
        yield* Stream.fromSubscription(changed).pipe(
          Stream.filter(
            (c) => Predicate.isTagged(c, "Updated") && c.machine.name === name && c.machine.state !== "connecting",
          ),
          Stream.runHead,
          Effect.timeoutOption(ADD_TIMEOUT),
        )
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
      const found = yield* link(name)

      return yield* askLink(found, "machine.load", (client) =>
        client["server.machine"]["machine.load"]({ query: {} }),
      ).pipe(
        Effect.catchTag("NoSuchSession", (e) =>
          Effect.fail(new MachineUnavailable({ machine: name, message: e.message })),
        ),
        Effect.timeoutOrElse({
          duration: LOAD_TIMEOUT,
          orElse: () =>
            Effect.fail(new MachineUnavailable({ machine: name, message: `${name} did not answer in 3 s` })),
        }),
      )
    }),

    link,
    usable,
    ask,

    answer,
    askLink,
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/Machines") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [RemoteStore.node, RemotePort.node, machineTransportNode, Plugins.node, Runtimes.node, Identity.node, App.node],
})
