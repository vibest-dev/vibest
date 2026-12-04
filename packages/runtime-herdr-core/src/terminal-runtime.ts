import { NodeFileSystem, NodePath } from "@effect/platform-node-shared"
import { api, type HcFailure, type HcClient, HcTransportError, type Notice } from "@vibest/herdr-core-sdk"
import type * as VibestPlugin from "@vibest/plugin/effect"
import { Runtime as RuntimeApi } from "@vibest/plugin/effect"
import { isInteractiveShell, isShellHandoff } from "@vibest/plugin/effect/launch"
import { shellRuntime } from "@vibest/plugin/effect/shell-terminal"
import { SessionPrefix } from "@vibest/schema/id"
import { Config, type Duration, Effect, Layer, Option, Predicate, type Scope, Schema, Stream } from "effect"

export const HcTerminal = Schema.Struct({
  address: Schema.NonEmptyString,
  socket: Schema.optionalKey(Schema.NonEmptyString),
})

export type HcTerminal = typeof HcTerminal.Type

export type Terminal = HcTerminal

export type Runtime = VibestPlugin.Runtime.RuntimeDefinition

export type RuntimeEvent = VibestPlugin.Runtime.RuntimeEvent<HcTerminal>

export type AgentState = VibestPlugin.Runtime.AgentState

export const hcTerminal = (socket: string, address: string, defaultSocket?: string): HcTerminal =>
  socket === defaultSocket ? { address } : { address, socket }

export const formatHcTerminal = (terminal: HcTerminal): string =>
  terminal.socket === undefined ? terminal.address : `${terminal.address}@${terminal.socket}`

export const agentStateOf = (status: api.Status | null | undefined): AgentState =>
  status === null || status === undefined
    ? "unknown"
    : status.state === "working" || status.state === "blocked"
      ? status.state
      : "idle"

export const KIND = "hc"

export const LABEL = {
  runtime: "vibest.runtime",
  project: "vibest.project",
  session: "vibest.session",
  seen: "herdr.seen",
  typed: "vibest.typed",
} as const

const SEEN_EVENTS = new Set(["turn", "labels"])

export const seenOf = (t: api.Terminal): VibestPlugin.Runtime.Seen => {
  const label = t.labels[LABEL.seen]
  const seen = label === undefined || !/^\d+$/.test(label) ? null : Number(label)

  return { finished: t.turn ?? 0, seen }
}

export const PRESENT_SESSION = "session"
export const PRESENT_PROJECT_ID = "projectId"

export const atShell = (foreground: Pick<api.Foreground, "name" | "argv"> | null | undefined): boolean =>
  foreground !== null &&
  foreground !== undefined &&
  isInteractiveShell(foreground.name) &&
  foreground.argv.slice(1).every((arg) => arg.startsWith("-"))

const slug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")

export const terminalName = (input: VibestPlugin.Runtime.OpenInput<HcTerminal>, attempt = 0) => {
  const id = input.launch.env["VIBEST_SESSION_ID"]
  const session = id !== undefined && SessionPrefix.test(id) ? id : undefined

  const base =
    session !== undefined
      ? slug(input.label) || slug(input.launch.env["VIBEST_HARNESS"] ?? "") || "agent"
      : slug(
          input.project
            .replace(/[\\/]+$/, "")
            .split(/[\\/]/)
            .at(-1) ?? "",
        )

  const suffix = `${session?.slice(-4).toLowerCase() ?? "main"}${attempt === 0 ? "" : `-${attempt + 1}`}`

  return `${base ? `${base.slice(0, 31 - suffix.length).replace(/-+$/, "")}-` : ""}${suffix}`
}

const NOT_FOUND_KINDS = new Set(["not_found", "finished", "machine_unknown"])

const codeOf = (kind: string): RuntimeApi.RuntimeError["code"] =>
  NOT_FOUND_KINDS.has(kind)
    ? "not_found"
    : kind === "blocked" || kind === "cancelled"
      ? "busy"
      : kind === "unavailable"
        ? "unreachable"
        : "failed"

export const failure = (
  error: HcFailure | { readonly _tag?: undefined; readonly message: string },
): RuntimeApi.RuntimeError => {
  if (Predicate.isTagged(error, "HcTransportError"))
    return new RuntimeApi.RuntimeError({ code: "unreachable", message: error.message })

  if (Predicate.isTagged(error, "HcError")) {
    const { kind, method } = error

    return new RuntimeApi.RuntimeError({ code: codeOf(kind), message: `${method}: ${error.message}` })
  }

  return new RuntimeApi.RuntimeError({ code: "failed", message: error.message })
}

const failWith = <A, R>(effect: Effect.Effect<A, HcFailure, R>) => effect.pipe(Effect.mapError(failure))

export const FOLLOW_ATTEMPTS = 8

const EXIT_EVENTS = new Set(["finished", "removed", "lost"])

const decodeCreated = Schema.decodeUnknownSync(api.Terminal)
const decodeStatus = Schema.decodeUnknownSync(Schema.Struct({ status: Schema.optional(Schema.NullOr(api.Status)) }))
const decodeForeground = Schema.decodeUnknownSync(Schema.NullishOr(api.Foreground))

const runsProgram = (t: api.Terminal) =>
  t.state === "live" && t.argv.length > 0 && !atShell(t.foreground ?? { name: t.argv[0]!, argv: t.argv })

const INCOMPATIBLE = ["HcGenerationMismatch", "HcCoreTooOld", "HcMethodsMissing"] as const

export const make = (deps: {
  readonly connect: (socketPath: string) => Effect.Effect<HcClient>
  readonly socket: string
  readonly scope: Scope.Scope
  readonly typedLaunch?: Duration.Input
  readonly name?: string
  readonly caller?: VibestPlugin.Runtime.RuntimeCaller<HcTerminal>
  readonly link?: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["link"]
  readonly locate?: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["locate"]
}): Effect.Effect<Runtime> =>
  Effect.gen(function* () {
    const home = yield* deps.connect(deps.socket)
    const clients = new Map<string, HcClient>([[deps.socket, home]])

    const shell =
      Option.getOrElse(yield* Config.option(Config.String("SHELL")).pipe(Effect.orDie), () => "") || "/bin/sh"

    const at = (socket: string, address: string) => hcTerminal(socket, address, deps.socket)

    return yield* shellRuntime<HcTerminal>(
      {
        scope: deps.scope,
        shell,
        platform: Layer.mergeAll(NodeFileSystem.layer, NodePath.layer),
        typedLaunch: deps.typedLaunch,
      },
      (kit) =>
        Effect.sync(() => {
          const clientAt = (socket: string) =>
            Effect.gen(function* () {
              const client = clients.get(socket) ?? (yield* deps.connect(socket))
              clients.set(socket, client)
              yield* kit.follow(socket)

              return client
            })

          const reach = (terminal: HcTerminal) =>
            clientAt(terminal.socket ?? deps.socket).pipe(Effect.map((hc) => ({ hc, address: terminal.address })))

          const on = <A>(terminal: HcTerminal, use: (hc: HcClient, address: string) => Effect.Effect<A, HcFailure>) =>
            reach(terminal).pipe(Effect.flatMap(({ hc, address }) => failWith(use(hc, address))))

          const get = (terminal: HcTerminal) =>
            on(terminal, (hc, address) => hc.call("terminal.get", { terminal: address }))

          const label = (terminal: HcTerminal, labels: Record<string, string>) =>
            on(terminal, (hc, address) => hc.call("terminal.label", { terminal: address, labels })).pipe(Effect.asVoid)

          const onNotice = (socket: string, notice: Notice): Effect.Effect<void, HcFailure> => {
            if (Predicate.isTagged(notice, "Subscribed"))
              return kit.reset(
                socket,
                notice.result.terminals.map((t) => [at(socket, t.address), runsProgram(t)] as const),
              )

            if (Predicate.isTagged(notice, "Notification"))
              return notice.method === "missed"
                ? Effect.fail(new HcTransportError({ method: "events.subscribe", message: "missed events" }))
                : Effect.void
            const { type, data } = notice.event
            const terminal = at(socket, notice.event.terminal)

            if (type === "created") {
              if (runsProgram(decodeCreated(data))) kit.running(terminal)

              return Effect.void
            }

            if (EXIT_EVENTS.has(type)) return kit.exited(terminal)

            if (type === "status") {
              const state = agentStateOf(decodeStatus(data).status)

              return state === "unknown" ? Effect.void : kit.publish({ type: "state", terminal, state })
            }

            if (SEEN_EVENTS.has(type)) return kit.publish({ type: "seen", terminal })

            if (type === "foreground")
              return kit.foreground(terminal, atShell(decodeForeground(data)) ? "shell" : "program")

            return Effect.void
          }

          const subscribe = (socket: string) =>
            Effect.suspend(() => {
              let subscribed = false
              const hc = clients.get(socket) ?? home

              return hc.subscribe({ labels: { [LABEL.runtime]: KIND } }).pipe(
                Stream.runForEach((notice) =>
                  onNotice(socket, notice).pipe(
                    Effect.tap(() =>
                      Effect.sync(() => {
                        if (Predicate.isTagged(notice, "Subscribed")) subscribed = true
                      }),
                    ),
                  ),
                ),
                Effect.ignore,
                Effect.map(() => subscribed),
              )
            })

          const report = (
            name: string,
            checks: ReadonlyArray<VibestPlugin.Runtime.RuntimeCheck> = [],
          ): VibestPlugin.Runtime.RuntimeReport => ({ name, checks })

          const open: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["open"] = (input) =>
            Effect.gen(function* () {
              const targetSocket = input.parent?.socket ?? input.near?.socket ?? deps.socket
              const parentAddress = input.parent?.address
              const project = input.launch.env["VIBEST_PROJECT_ID"]
              const session = input.launch.env["VIBEST_SESSION_ID"]
              const argv = isShellHandoff(input.launch) ? [] : ((yield* kit.program(input.launch)) ?? [])
              const { VIBEST_EXECUTION: _, ...shellEnv } = input.launch.env

              const runOn = (socket: string, parent: string | undefined) =>
                Effect.gen(function* () {
                  const hc = yield* clientAt(socket)
                  let attempt = 0

                  const started = yield* failWith(
                    Effect.suspend(() =>
                      hc.call("terminal.run", {
                        argv: [...argv],
                        name: terminalName(input, attempt++),
                        cwd: input.cwd,
                        env: shellEnv,
                        labels: {
                          [LABEL.runtime]: KIND,
                          [LABEL.seen]: "0",
                          ...(project !== undefined && { [LABEL.project]: project }),
                          ...(session !== undefined && { [LABEL.session]: session }),
                        },
                        keep: true,
                        no_notify: true,
                        ...(parent !== undefined ? { parent, outlive_parent: true } : { no_parent: true }),
                      }),
                    ).pipe(
                      Effect.retry({
                        while: (e) => Predicate.isTagged(e, "HcError") && e.kind === "name_taken",
                        times: 8,
                      }),
                    ),
                  )

                  return at(socket, started.address)
                })

              if (parentAddress === undefined && targetSocket === deps.socket)
                return yield* runOn(deps.socket, undefined)

              return yield* runOn(targetSocket, parentAddress).pipe(
                Effect.catchIf(
                  (e) =>
                    (parentAddress !== undefined && e.code === "not_found") ||
                    (targetSocket !== deps.socket && e.code === "unreachable"),
                  (e) => runOn(e.code === "unreachable" ? deps.socket : targetSocket, undefined),
                ),
              )
            })

          const finished = (terminal: HcTerminal) => `terminal ${formatHcTerminal(terminal)} has finished`

          return {
            channel: (terminal) => terminal.socket ?? deps.socket,
            attempts: (socket) => (socket === deps.socket ? Number.POSITIVE_INFINITY : FOLLOW_ATTEMPTS),
            subscribe,
            info: (terminal) =>
              get(terminal).pipe(
                Effect.map((t) => {
                  const typed = t.labels[LABEL.typed]

                  return {
                    ...(t.state !== "live" && {
                      ended: { reason: finished(terminal), exitCode: t.exit_code ?? undefined },
                    }),
                    foreground:
                      t.foreground === null || t.foreground === undefined
                        ? "starting"
                        : atShell(t.foreground)
                          ? "shell"
                          : "program",
                    typedAt: typed === undefined || !/^\d+$/.test(typed) ? undefined : Number(typed),
                  }
                }),
              ),
            type: (terminal, text) =>
              on(terminal, (hc, address) => hc.call("terminal.send", { terminal: address, text })).pipe(Effect.asVoid),
            typed: (terminal, typedAt) =>
              label(terminal, { [LABEL.typed]: typedAt === undefined ? "" : String(typedAt) }),
            close: (terminal) =>
              Effect.gen(function* () {
                const t = yield* get(terminal)

                if (t.state === "live")
                  yield* on(terminal, (hc, address) => hc.call("terminal.kill", { terminal: address }))
                yield* on(terminal, (hc, address) => hc.call("terminal.rm", { terminal: address }))
              }),
            definition: {
              id: KIND,
              ...(deps.name !== undefined && { name: deps.name }),
              ...(deps.caller !== undefined && { caller: deps.caller }),
              ...(deps.link !== undefined && { link: deps.link }),
              ...(deps.locate !== undefined && { locate: deps.locate }),
              terminal: HcTerminal,
              format: formatHcTerminal,
              status: () =>
                home.hello.pipe(
                  Effect.as({ status: "online" as const }),
                  Effect.catchTag(INCOMPATIBLE, (e) =>
                    Effect.succeed({ status: "blocked" as const, reason: e.message }),
                  ),
                  Effect.catch(() =>
                    Effect.succeed({
                      status: "offline" as const,
                      reason: `no herdr-core answers at ${home.socketPath} (start one with hc server start)`,
                    }),
                  ),
                ),
              doctor: () =>
                home.hello.pipe(
                  Effect.map((hello) => report(`herdr-core ${hello.version.replace(/^hc /, "")}`)),
                  Effect.catchTag(INCOMPATIBLE, () => Effect.succeed(report("herdr-core"))),
                  Effect.catch(() =>
                    Effect.succeed(
                      report("herdr-core", [{ ok: false, text: "herdr-core is not running", fix: "hc server start" }]),
                    ),
                  ),
                ),
              open,
              send: (terminal, { text, keys }) =>
                Effect.gen(function* () {
                  if (text !== undefined)
                    yield* on(terminal, (hc, address) => hc.call("terminal.send", { terminal: address, text }))

                  if (keys !== undefined && keys.length > 0)
                    yield* on(terminal, (hc, address) =>
                      hc.call("terminal.keys", { terminal: address, keys: [...keys] }),
                    )
                }),
              read: (terminal, lines) =>
                on(terminal, (hc, address) => hc.call("terminal.read", { terminal: address, lines })).pipe(
                  Effect.map((r) => r.text),
                ),
              state: (terminal) =>
                get(terminal).pipe(
                  Effect.flatMap((t) =>
                    t.state === "live"
                      ? Effect.succeed(agentStateOf(t.status))
                      : Effect.fail(new RuntimeApi.RuntimeError({ code: "not_found", message: finished(terminal) })),
                  ),
                ),
              seen: (terminal) => get(terminal).pipe(Effect.map(seenOf)),
              see: (terminal, finishedTurn) => label(terminal, { [LABEL.seen]: String(finishedTurn) }),
              present: (terminal, info) => {
                const session = info[PRESENT_SESSION]
                const project = info[PRESENT_PROJECT_ID]

                if (session === undefined || session === "" || project === undefined || project === "")
                  return Effect.void

                return label(terminal, {
                  [LABEL.runtime]: KIND,
                  [LABEL.project]: project,
                  [LABEL.session]: session,
                  "herdr.space": "",
                  "herdr.tab": "",
                  [LABEL.typed]: String(Date.now()),
                })
              },
              attach: (_target, terminal) =>
                terminal === undefined
                  ? []
                  : ["env", `HC_SOCKET=${terminal.socket ?? deps.socket}`, "hc", "attach", terminal.address],
            },
          }
        }),
    )
  })
