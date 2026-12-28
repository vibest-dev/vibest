import { AgentStatus } from "@vibest/schema/session"
import { formatTerminalTarget } from "@vibest/schema/terminal"
import { Deferred, Duration, Effect, Option, PubSub, Queue, Ref, Schema, Stream } from "effect"

import type { Transform } from "./registration.ts"

export type { AgentStatus }

const isReported = Schema.is(AgentStatus)

export const reportedStatus = (state: string): AgentStatus => (isReported(state) ? state : "unknown")

export interface Launch {
  readonly harness?: string
  readonly argv: ReadonlyArray<string>
  readonly prompt?: string
  readonly env: Readonly<Record<string, string>>
  readonly launchEnv?: Readonly<Record<string, string>>
}

export type TerminalTarget = Readonly<Record<string, string>>

export type Terminal = TerminalTarget

export type TerminalSchema<T> = Schema.Codec<T, TerminalTarget>

export interface Remote {
  readonly environmentName: string
  readonly target: string | undefined
  readonly link: Readonly<Record<string, string>>
}

export interface Located<T = TerminalTarget> {
  readonly missing: boolean
  readonly terminals: ReadonlyMap<string, T>
  readonly as?: string
  readonly note?: string
}

export class RuntimeError extends Schema.TaggedError<RuntimeError>()("RuntimeError", {
  code: Schema.Literals(["not_found", "busy", "unreachable", "incompatible", "failed"]),
  message: Schema.String,
}) {}

export type RuntimeStatus =
  | { readonly status: "online" }
  | { readonly status: "offline" | "blocked"; readonly reason: string }

export interface RuntimeCheck {
  readonly ok: boolean
  readonly subject?: string
  readonly text: string
  readonly fix?: string
}

export interface RuntimeReport {
  readonly name: string
  readonly checks: ReadonlyArray<RuntimeCheck>
}

export type RuntimeEvent<T = TerminalTarget> =
  | { readonly type: "exited"; readonly terminal: T }
  | { readonly type: "status"; readonly terminal: T; readonly status: AgentStatus }
  | { readonly type: "runtime"; readonly status: RuntimeStatus }
  | { readonly type: "mirrors" }

const sameStatus = (a: RuntimeStatus, b: RuntimeStatus) =>
  a.status === b.status && ("reason" in a ? a.reason : undefined) === ("reason" in b ? b.reason : undefined)

export interface RuntimeEvents<T = TerminalTarget> {
  readonly events: Stream.Stream<RuntimeEvent<T>>
  readonly publish: (event: Exclude<RuntimeEvent<T>, { readonly type: "runtime" }>) => Effect.Effect<void>
  readonly status: (status: RuntimeStatus) => Effect.Effect<void>
  readonly recheck: Effect.Effect<void>
  readonly pause: (delay: Duration.Input) => Effect.Effect<void>
}

export const makeEvents = <T = TerminalTarget>(initial: RuntimeStatus): Effect.Effect<RuntimeEvents<T>> =>
  Effect.gen(function* () {
    const pubsub = yield* PubSub.unbounded<RuntimeEvent<T>>()
    const current = yield* Ref.make(initial)
    const wake = yield* Queue.sliding<void>(1)

    return {
      events: Stream.unwrap(
        PubSub.subscribe(pubsub).pipe(
          Effect.flatMap((subscription) =>
            Effect.map(Ref.get(current), (status) =>
              Stream.succeed<RuntimeEvent<T>>({ type: "runtime", status }).pipe(
                Stream.concat(Stream.fromSubscription(subscription)),
              ),
            ),
          ),
        ),
      ),
      publish: (event) => Effect.asVoid(PubSub.publish(pubsub, event)),
      status: (next) =>
        Ref.modify(current, (before) => [!sameStatus(before, next), next] as const).pipe(
          Effect.flatMap((changed) =>
            changed ? Effect.asVoid(PubSub.publish(pubsub, { type: "runtime", status: next })) : Effect.void,
          ),
        ),
      recheck: Effect.asVoid(Queue.offer(wake, undefined)),
      pause: (delay) => Effect.raceFirst(Effect.sleep(delay), Queue.take(wake)),
    }
  })

const SHELL_WAIT = Duration.seconds(30)

export const makeShellWaiters = () => {
  const waiting = new Map<string, Set<Deferred.Deferred<void>>>()

  return {
    wake: (key: string) =>
      Effect.forEach(waiting.get(key) ?? [], (waiter) => Deferred.succeed(waiter, undefined), { discard: true }),
    wait: (key: string, label: string, ready: Effect.Effect<boolean, RuntimeError>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          const back = Deferred.makeUnsafe<void>()
          const waiters = waiting.get(key) ?? new Set()
          waiting.set(key, waiters.add(back))

          return back
        }),
        (back) =>
          Effect.flatMap(ready, (atShell) =>
            atShell
              ? Effect.void
              : Deferred.await(back).pipe(
                  Effect.timeoutOrElse({
                    duration: SHELL_WAIT,
                    orElse: () =>
                      new RuntimeError({
                        code: "busy",
                        message: `terminal ${label} did not come back to its shell within ${Duration.format(SHELL_WAIT)}`,
                      }),
                  }),
                ),
          ),
        (back) =>
          Effect.sync(() => {
            const waiters = waiting.get(key)
            waiters?.delete(back)

            if (waiters?.size === 0) waiting.delete(key)
          }),
      ),
  }
}

export type ShellWaiters = ReturnType<typeof makeShellWaiters>

type CallerValues = Readonly<Record<string, string | undefined>>

export interface RuntimeCaller<T = TerminalTarget> {
  readonly env: ReadonlyArray<string>
  readonly terminal: (env: CallerValues) => Effect.Effect<T | undefined, unknown>
  readonly ready?: (env: CallerValues) => Effect.Effect<boolean, unknown>
  readonly missing?: string
  readonly target?: (env: CallerValues, named?: string) => string | undefined
}

export interface OpenInput<T = TerminalTarget> {
  readonly projectId?: string
  readonly directory: string
  readonly cwd: string
  readonly launch: Launch
  readonly label: string
  readonly parent?: T
  readonly near?: T
  readonly split?: boolean
  readonly focus?: boolean
  readonly target?: string
  readonly remote?: boolean
}

export interface SessionTerminal<T = TerminalTarget> {
  readonly terminal: T
  readonly sessionId: string
  readonly close: Effect.Effect<void, RuntimeError>
}

export interface RuntimeDefinition<T = TerminalTarget> {
  readonly id: string
  readonly name?: string
  readonly caller?: RuntimeCaller<T>
  readonly format?: (terminal: T) => string

  readonly open: (input: OpenInput<T>) => Effect.Effect<T, RuntimeError>
  readonly send: (
    terminal: T,
    input: { readonly text?: string; readonly keys?: ReadonlyArray<string>; readonly force?: boolean },
  ) => Effect.Effect<void, RuntimeError>
  readonly read: (terminal: T, lines: number) => Effect.Effect<string, RuntimeError>
  readonly process: (
    terminal: T,
  ) => Effect.Effect<{ readonly running: boolean; readonly exitCode?: number }, RuntimeError>
  readonly close: (terminal: T) => Effect.Effect<void, RuntimeError>
  readonly events: Stream.Stream<RuntimeEvent<T>>

  readonly agentStatus?: (terminal: T) => Effect.Effect<AgentStatus, RuntimeError>
  readonly harnessSessionId?: (terminal: T) => Effect.Effect<string | null, RuntimeError>
  readonly run?: (terminal: T, launch: Launch) => Effect.Effect<void, RuntimeError>
  readonly present?: (terminal: T, info: Readonly<Record<string, string>>) => Effect.Effect<void, RuntimeError>
  readonly doctor?: (harnesses: ReadonlyArray<string>) => Effect.Effect<RuntimeReport>
  readonly attach?: (target: string | undefined, terminal?: T) => ReadonlyArray<string>
  readonly link?: () => Effect.Effect<Readonly<Record<string, string>> | undefined>
  readonly recheck?: () => Effect.Effect<void>
  readonly locate?: (remote: Remote, sessions: ReadonlyMap<string, T>) => Effect.Effect<Located<T>>
  readonly sessionTerminals?: () => Effect.Effect<ReadonlyArray<SessionTerminal<T>>, RuntimeError>
  readonly splits?: boolean
}

export interface TypedRuntimeDefinition<T> extends RuntimeDefinition<T> {
  readonly terminal: TerminalSchema<T>
}

export const define = <T>(spec: TypedRuntimeDefinition<T>): RuntimeDefinition => {
  const decodeOpt = Schema.decodeUnknownOption(spec.terminal)
  const encodeSync = Schema.encodeUnknownSync(spec.terminal)

  const decode = (raw: TerminalTarget): Effect.Effect<T, RuntimeError> => {
    const parsed = decodeOpt(raw)

    return Option.isSome(parsed)
      ? Effect.succeed(parsed.value)
      : Effect.fail(new RuntimeError({ code: "not_found", message: `invalid ${spec.id} terminal target` }))
  }

  const encode = (value: T): TerminalTarget => encodeSync(value)

  const wrap =
    <A>(fn: (terminal: T) => Effect.Effect<A, RuntimeError>) =>
    (raw: TerminalTarget) =>
      Effect.flatMap(decode(raw), fn)

  const caller: RuntimeCaller | undefined =
    spec.caller === undefined
      ? undefined
      : {
          env: spec.caller.env,
          terminal: (env) =>
            spec.caller!.terminal(env).pipe(Effect.map((found) => (found === undefined ? undefined : encode(found)))),
          ...(spec.caller.ready !== undefined && { ready: spec.caller.ready }),
          ...(spec.caller.missing !== undefined && { missing: spec.caller.missing }),
          ...(spec.caller.target !== undefined && { target: spec.caller.target }),
        }

  return {
    id: spec.id,
    ...(spec.name !== undefined && { name: spec.name }),
    ...(caller !== undefined && { caller }),
    ...(spec.format !== undefined && {
      format: (raw: TerminalTarget) => {
        const parsed = decodeOpt(raw)

        return Option.isSome(parsed) ? spec.format!(parsed.value) : formatTerminalTarget(raw)
      },
    }),
    open: (input) =>
      Effect.gen(function* () {
        const parent = input.parent === undefined ? undefined : yield* decode(input.parent)
        const near = input.near === undefined ? undefined : yield* decode(input.near)

        const opened = yield* spec.open({
          ...(input.projectId !== undefined && { projectId: input.projectId }),
          directory: input.directory,
          cwd: input.cwd,
          launch: input.launch,
          label: input.label,
          ...(parent !== undefined && { parent }),
          ...(near !== undefined && { near }),
          ...(input.split !== undefined && { split: input.split }),
          ...(input.focus !== undefined && { focus: input.focus }),
          ...(input.target !== undefined && { target: input.target }),
          ...(input.remote !== undefined && { remote: input.remote }),
        })

        return encode(opened)
      }),
    send: (raw, input) => Effect.flatMap(decode(raw), (t) => spec.send(t, input)),
    read: (raw, lines) => Effect.flatMap(decode(raw), (t) => spec.read(t, lines)),
    process: wrap(spec.process),
    close: wrap(spec.close),
    events: spec.events.pipe(
      Stream.map((event): RuntimeEvent =>
        "terminal" in event ? { ...event, terminal: encode(event.terminal) } : event,
      ),
    ),
    ...(spec.agentStatus !== undefined && { agentStatus: wrap(spec.agentStatus) }),
    ...(spec.harnessSessionId !== undefined && { harnessSessionId: wrap(spec.harnessSessionId) }),
    ...(spec.run !== undefined && { run: (raw, launch) => Effect.flatMap(decode(raw), (t) => spec.run!(t, launch)) }),
    ...(spec.present !== undefined && {
      present: (raw, info) => Effect.flatMap(decode(raw), (t) => spec.present!(t, info)),
    }),
    ...(spec.doctor !== undefined && { doctor: spec.doctor }),
    ...(spec.attach !== undefined && {
      attach: (target, raw) => {
        const parsed = raw === undefined ? undefined : Option.getOrUndefined(decodeOpt(raw))

        return spec.attach!(target, parsed)
      },
    }),
    ...(spec.link !== undefined && { link: spec.link }),
    ...(spec.recheck !== undefined && { recheck: spec.recheck }),
    ...(spec.splits === true && { splits: true }),
    ...(spec.sessionTerminals !== undefined && {
      sessionTerminals: () =>
        Effect.map(spec.sessionTerminals!(), (found) =>
          found.map((s): SessionTerminal => ({ ...s, terminal: encode(s.terminal) })),
        ),
    }),
    ...(spec.locate !== undefined && {
      locate: (remote, sessions) =>
        Effect.gen(function* () {
          const decoded = new Map<string, T>()

          for (const [id, raw] of sessions) {
            const parsed = decodeOpt(raw)

            if (Option.isSome(parsed)) decoded.set(id, parsed.value)
          }

          const located = yield* spec.locate!(remote, decoded)
          const encoded = new Map<string, TerminalTarget>()

          for (const [id, t] of located.terminals) encoded.set(id, encode(t))

          return { ...located, terminals: encoded }
        }),
    }),
  }
}

export interface RuntimeEditor {
  add(definition: RuntimeDefinition): void
}

export interface RuntimeDomain {
  readonly transform: Transform<RuntimeEditor>
}
