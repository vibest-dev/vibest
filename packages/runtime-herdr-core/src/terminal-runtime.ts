import { api, type HcFailure, type HcClient, HcTransportError, type Notice } from "@vibest/herdr-core-sdk"
import type * as VibestPlugin from "@vibest/plugin/builtin"
import { Runtime as RuntimeApi } from "@vibest/plugin/builtin"
import { isShellHandoff, launchLine, typedLine } from "@vibest/plugin/builtin/launch"
import { Host } from "@vibest/plugin/host"
import { SessionPrefix } from "@vibest/schema/id"
import {
  Clock,
  Config,
  Context,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  Predicate,
  type Scope,
  Schedule,
  Schema,
  Stream,
} from "effect"

export const HcTerminal = Schema.Struct({
  address: Schema.NonEmptyString,
  socket: Schema.optionalKey(Schema.NonEmptyString),
})

export type HcTerminal = typeof HcTerminal.Type

export type Terminal = HcTerminal

export type Runtime = VibestPlugin.Runtime.RuntimeDefinition

export type RuntimeEvent = VibestPlugin.Runtime.RuntimeEvent<HcTerminal>

export type AgentStatus = VibestPlugin.Runtime.AgentStatus

export const hcTerminal = (socket: string, address: string, defaultSocket?: string): HcTerminal =>
  socket === defaultSocket ? { address } : { address, socket }

export const formatHcTerminal = (terminal: HcTerminal): string =>
  terminal.socket === undefined ? terminal.address : `${terminal.address}@${terminal.socket}`

export const agentStateOf = (status: api.Status | null | undefined): AgentStatus =>
  status === null || status === undefined ? "unknown" : RuntimeApi.reportedStatus(status.state)

export const KIND = "hc"

export const HC_INSTALL = "curl -fsSL https://releases.herdr.dev/core/install.sh | sh"

export const startHc = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  for (const dir of (yield* Config.String("PATH").pipe(Config.withDefault(""))).split(":")) {
    const info = dir === "" ? Option.none() : yield* Effect.option(fs.stat(path.join(dir, "hc")))

    if (Option.isSome(info) && info.value.type === "File" && (info.value.mode & 0o111) !== 0) return "hc server start"
  }

  return HC_INSTALL
}).pipe(Effect.orDie)

const notAnswering = (fix: string) =>
  fix === HC_INSTALL ? `hc is not installed; install it with ${fix}` : `start one with ${fix}`

export const LABEL = {
  runtime: "vibest.runtime",
  project: "vibest.project",
  session: "vibest.session",
  typed: "vibest.typed",
  space: "herdr.space",
  tab: "herdr.tab",
} as const

export const sessionPlace = (projectId: string, sessionId: string) => ({
  [LABEL.space]: `vibest-${projectId}`,
  [LABEL.tab]: `vibest-${sessionId}`,
})

export const TYPED_LAUNCH_MS = 120_000

export const shellTypedRecently = (
  labels: Readonly<Record<string, string>> | undefined,
  atShellNow: boolean,
  now: number,
  windowMs: number,
): boolean => {
  if (!atShellNow) return false
  const typed = labels?.[LABEL.typed]

  if (typed === undefined || !/^\d+$/.test(typed)) return false

  return now - Number(typed) < windowMs
}

export const PRESENT_SESSION = "session"
export const PRESENT_PROJECT_ID = "projectId"

const INTERACTIVE_SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "nu"])

const shellLike = (foreground: Pick<api.Foreground, "name" | "argv">): boolean => {
  const name = foreground.name.replace(/^-/, "").replace(/^.*\//, "")

  return INTERACTIVE_SHELLS.has(name) && foreground.argv.slice(1).every((arg) => arg.startsWith("-"))
}

export const atShell = (
  root: number | null | undefined,
  foreground: Pick<api.Foreground, "name" | "argv" | "pid"> | null | undefined,
): boolean =>
  root !== null &&
  root !== undefined &&
  foreground !== null &&
  foreground !== undefined &&
  foreground.pid === root &&
  shellLike(foreground)

const POSIX_SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"])

export const inLoginShell = (shell: string, argv: ReadonlyArray<string>): ReadonlyArray<string> => {
  const name = shell.replace(/^.*\//, "")

  if (POSIX_SHELLS.has(name)) return [shell, "-lic", '"$@"; exec "$0" -li', shell, ...argv]

  if (name === "fish") return [shell, "-lic", "command $argv[2..]; exec $argv[1] -li", shell, ...argv]

  return ["/bin/sh", "-c", '"$@"; exec "$0" -i', shell, ...argv]
}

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
      ? slug(input.label) || slug(input.launch.harness ?? "") || "agent"
      : slug(
          input.directory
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

const historyBeyond = (rows: number, lines: number) => Math.max(0, lines - rows)

const lastLines = (text: string, lines: number) => (lines > 0 ? text.split("\n").slice(-lines).join("\n") : text)

const failWith = <A, R>(effect: Effect.Effect<A, HcFailure, R>) => effect.pipe(Effect.mapError(failure))

const SHELL_WAIT = Duration.seconds(30)
export const FOLLOW_ATTEMPTS = 8

const FOLLOW_BACKOFF = Host.reconnectSchedule({ first: Duration.millis(500), max: Duration.seconds(30) })

const EXIT_EVENTS = new Set(["finished", "removed", "lost"])

const decodeCreated = Schema.decodeUnknownSync(api.Terminal)
const decodeLabelledIn = Schema.decodeUnknownSync(Schema.Struct({ record: Schema.optional(api.Terminal) }))
const decodeStatus = Schema.decodeUnknownSync(Schema.Struct({ status: Schema.optional(Schema.NullOr(api.Status)) }))
const decodeForeground = Schema.decodeUnknownSync(Schema.NullishOr(api.Foreground))

type Core = {
  readonly hc: HcClient
  readonly busy: Set<string>
  readonly waiting: Map<string, Set<Deferred.Deferred<void>>>
}

export class HcConnector extends Context.Service<
  HcConnector,
  { readonly connect: (socketPath: string) => Effect.Effect<HcClient> }
>()("@vibest/runtime-herdr-core/HcConnector") {}

export const make = (options: {
  readonly socket: string
  readonly typedLaunch?: Duration.Input
  readonly name?: string
  readonly caller?: VibestPlugin.Runtime.RuntimeCaller<HcTerminal>
  readonly link?: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["link"]
  readonly locate?: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["locate"]
}): Effect.Effect<Runtime, never, HcConnector | Scope.Scope | FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const { connect } = yield* HcConnector
    const scope = yield* Effect.scope
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const typedLaunchMs = Duration.toMillis(options.typedLaunch ?? Duration.millis(TYPED_LAUNCH_MS))
    const cores = new Map<string, Core>()
    const home = yield* connect(options.socket)

    const blocked = (e: { readonly message: string }) =>
      Effect.succeed<VibestPlugin.Runtime.RuntimeStatus>({ status: "blocked", reason: e.message })

    const startFix = startHc.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    )

    const offline = Effect.map(startFix, (fix): VibestPlugin.Runtime.RuntimeStatus => ({
      status: "offline",
      reason: `no herdr-core answers at ${home.socketPath} (${notAnswering(fix)})`,
    }))

    const probe = home.hello.pipe(
      Effect.as<VibestPlugin.Runtime.RuntimeStatus>({ status: "online" }),
      Effect.catchTags({
        HcGenerationMismatch: blocked,
        HcCoreTooOld: blocked,
        HcMethodsMissing: blocked,
      }),
      Effect.catch(() => offline),
    )

    const events = yield* RuntimeApi.makeEvents<HcTerminal>({
      status: "offline",
      reason: `connecting to herdr-core at ${home.socketPath}`,
    })

    const shell =
      Option.getOrElse(yield* Config.option(Config.String("SHELL")).pipe(Effect.orDie), () => "") || "/bin/sh"

    const wake = (core: Core, address: string) =>
      Effect.forEach(core.waiting.get(address) ?? [], (waiter) => Deferred.succeed(waiter, undefined), {
        discard: true,
      })

    const exited = (socket: string, core: Core, address: string) => {
      core.busy.delete(address)

      return wake(core, address).pipe(
        Effect.andThen(events.publish({ type: "exited", terminal: hcTerminal(socket, address, options.socket) })),
      )
    }

    const track = (core: Core, t: api.Terminal) => {
      if (
        t.state === "live" &&
        t.argv.length > 0 &&
        !(t.foreground === null || t.foreground === undefined
          ? shellLike({ name: t.argv[0]!, argv: t.argv })
          : atShell(t.pid, t.foreground))
      )
        core.busy.add(t.address)
    }

    const placeOrphans = (core: Core) =>
      core.hc.call("terminal.list", {}).pipe(
        Effect.flatMap(({ terminals }) => {
          const live = new Set(terminals.flatMap((t) => (t.state === "live" ? [t.address] : [])))

          return Effect.forEach(
            terminals,
            (t) => {
              const project = t.labels[LABEL.project]
              const session = t.labels[LABEL.session]

              return t.state === "live" &&
                !t.address.includes("/") &&
                !live.has(t.parent ?? t.address) &&
                t.labels[LABEL.runtime] === KIND &&
                !t.labels[LABEL.space] &&
                project &&
                session
                ? core.hc.call("terminal.label", { terminal: t.address, labels: sessionPlace(project, session) })
                : Effect.void
            },
            { discard: true },
          )
        }),
        Effect.ignore,
      )

    const onNotice = (socket: string, core: Core, notice: Notice): Effect.Effect<void, HcFailure> => {
      if (Predicate.isTagged(notice, "Subscribed"))
        return Effect.gen(function* () {
          core.busy.clear()

          for (const t of notice.result.terminals) track(core, t)

          for (const t of notice.result.terminals) if (!core.busy.has(t.address)) yield* wake(core, t.address)

          if (socket === options.socket) yield* events.status({ status: "online" })
          yield* placeOrphans(core)
        })

      if (Predicate.isTagged(notice, "Notification"))
        return notice.method === "missed"
          ? Effect.fail(new HcTransportError({ method: "events.subscribe", message: "missed events" }))
          : Effect.void
      const { type, terminal, data } = notice.event

      if (type === "created") {
        track(core, decodeCreated(data))

        return Effect.void
      }

      if (type === "labels") {
        const added = decodeLabelledIn(data).record

        if (added !== undefined) track(core, added)

        return Effect.void
      }

      if (EXIT_EVENTS.has(type)) return exited(socket, core, terminal).pipe(Effect.andThen(placeOrphans(core)))

      if (type === "status") {
        const state = agentStateOf(decodeStatus(data).status)

        return state === "unknown"
          ? Effect.void
          : events.publish({
              type: "status",
              terminal: hcTerminal(socket, terminal, options.socket),
              status: state,
            })
      }

      if (type === "foreground") {
        const foreground = decodeForeground(data)

        if (foreground === null || foreground === undefined || !shellLike(foreground)) {
          core.busy.add(terminal)

          return core.hc
            .call("terminal.label", { terminal, labels: { [LABEL.typed]: "" } })
            .pipe(Effect.asVoid, Effect.ignore)
        }

        return core.hc.call("terminal.get", { terminal }).pipe(
          Effect.flatMap((t) =>
            !atShell(t.pid, t.foreground)
              ? Effect.void
              : core.busy.has(terminal)
                ? exited(socket, core, terminal)
                : wake(core, terminal),
          ),
          Effect.ignore,
        )
      }

      return Effect.void
    }

    const follow = (socket: string, core: Core) =>
      Effect.gen(function* () {
        let failures = 0
        let step = yield* Schedule.toStep(FOLLOW_BACKOFF)

        while (socket === options.socket || failures < FOLLOW_ATTEMPTS) {
          let subscribed = false
          yield* core.hc.subscribe({ labels: { [LABEL.runtime]: KIND } }).pipe(
            Stream.runForEach((notice) =>
              onNotice(socket, core, notice).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    if (Predicate.isTagged(notice, "Subscribed")) subscribed = true
                  }),
                ),
              ),
            ),
            Effect.ignore,
          )

          if (socket === options.socket)
            yield* events.status(
              yield* Effect.map(probe, (now) =>
                now.status === "online"
                  ? { status: "offline" as const, reason: `herdr-core at ${socket} dropped the event subscription` }
                  : now,
              ),
            )

          if (subscribed) step = yield* Schedule.toStep(FOLLOW_BACKOFF)

          failures = subscribed ? 1 : failures + 1
          const [, delay] = yield* Effect.orDie(step(yield* Clock.currentTimeMillis, undefined))
          yield* socket === options.socket ? events.pause(delay) : Effect.sleep(delay)
        }
      })

    const coreAt = (socket: string) =>
      Effect.gen(function* () {
        const known = cores.get(socket)

        if (known !== undefined) return known

        const core: Core = {
          hc: socket === options.socket ? home : yield* connect(socket),
          busy: new Set(),
          waiting: new Map(),
        }

        cores.set(socket, core)
        yield* follow(socket, core).pipe(Effect.ensuring(Effect.sync(() => cores.delete(socket))), Effect.forkIn(scope))

        return core
      })

    const reach = (terminal: HcTerminal) =>
      Effect.gen(function* () {
        const socket = terminal.socket ?? options.socket
        const core = yield* coreAt(socket)

        return { hc: core.hc, core, socket, address: terminal.address }
      })

    const get = (terminal: Terminal) =>
      reach(terminal).pipe(
        Effect.flatMap(({ hc, address }) => failWith(hc.call("terminal.get", { terminal: address }))),
      )

    const report = (
      name: string,
      checks: ReadonlyArray<VibestPlugin.Runtime.RuntimeCheck> = [],
    ): VibestPlugin.Runtime.RuntimeReport => ({ name, checks })

    const incompatible = () => Effect.succeed(report("herdr-core"))

    const doctor: NonNullable<Runtime["doctor"]> = () =>
      home.hello.pipe(
        Effect.map((hello) => report(`herdr-core ${hello.version.replace(/^hc /, "")}`)),
        Effect.catchTags({
          HcGenerationMismatch: incompatible,
          HcCoreTooOld: incompatible,
          HcMethodsMissing: incompatible,
        }),
        Effect.catch(() =>
          Effect.map(startFix, (fix) =>
            report("herdr-core", [
              { ok: false, text: fix === HC_INSTALL ? "hc is not installed" : "herdr-core is not running", fix },
            ]),
          ),
        ),
      )

    const typeLine = (hc: HcClient, address: string, text: string) =>
      failWith(hc.call("terminal.send", { terminal: address, text })).pipe(Effect.asVoid)

    const written = <A>(line: Effect.Effect<A, { readonly message: string }, FileSystem.FileSystem | Path.Path>) =>
      line.pipe(
        Effect.mapError((e) => new RuntimeApi.RuntimeError({ code: "failed", message: e.message })),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      )

    const typed = (launch: VibestPlugin.Launch) => written(typedLine(launch))

    const argvOf = (launch: VibestPlugin.Launch) =>
      launch.argv.length === 0 || isShellHandoff(launch)
        ? Effect.succeed([])
        : written(launchLine(launch)).pipe(Effect.map((argv) => inLoginShell(shell, argv)))

    const open: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["open"] = (input) =>
      Effect.gen(function* () {
        const targetSocket = input.parent?.socket ?? input.near?.socket ?? options.socket
        const parentAddress = input.parent?.address
        const project = input.projectId
        const session = input.launch.env["VIBEST_SESSION_ID"]
        const argv = yield* argvOf(input.launch)

        const runOn = (socket: string, parent: string | undefined) =>
          Effect.gen(function* () {
            const core = yield* coreAt(socket)
            let attempt = 0

            const started = yield* failWith(
              Effect.suspend(() =>
                core.hc.call("terminal.run", {
                  argv: [...argv],
                  name: terminalName(input, attempt++),
                  cwd: input.cwd,
                  env: input.launch.env,
                  labels: {
                    [LABEL.runtime]: KIND,
                    ...(project !== undefined && { [LABEL.project]: project }),
                    ...(session !== undefined && { [LABEL.session]: session }),
                    ...(parent === undefined &&
                      project !== undefined &&
                      session !== undefined &&
                      sessionPlace(project, session)),
                  },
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

            return hcTerminal(socket, started.address, options.socket)
          })

        if (parentAddress === undefined && targetSocket === options.socket)
          return yield* runOn(options.socket, undefined)

        return yield* runOn(targetSocket, parentAddress).pipe(
          Effect.catchIf(
            (e) =>
              (parentAddress !== undefined && e.code === "not_found") ||
              (targetSocket !== options.socket && e.code === "unreachable"),
            (e) => runOn(e.code === "unreachable" ? options.socket : targetSocket, undefined),
          ),
        )
      })

    const send: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["send"] = (terminal, { text, keys }) =>
      Effect.gen(function* () {
        const { hc, address } = yield* reach(terminal)

        if (text !== undefined) yield* failWith(hc.call("terminal.send", { terminal: address, text }))

        if (keys !== undefined && keys.length > 0)
          yield* failWith(hc.call("terminal.keys", { terminal: address, keys: [...keys] }))
      })

    const read: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["read"] = (terminal, lines) =>
      reach(terminal).pipe(
        Effect.flatMap(({ hc, address }) =>
          failWith(hc.call("terminal.get", { terminal: address })).pipe(
            Effect.flatMap((t) =>
              failWith(hc.call("terminal.read", { terminal: address, lines: historyBeyond(t.rows, lines) })),
            ),
          ),
        ),
        Effect.map((r) => lastLines(r.text, lines)),
      )

    const agentStatus: NonNullable<VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["agentStatus"]> = (terminal) =>
      get(terminal).pipe(
        Effect.flatMap((t) =>
          t.state === "live"
            ? Effect.succeed(agentStateOf(t.status))
            : Effect.fail(
                new RuntimeApi.RuntimeError({
                  code: "not_found",
                  message: `terminal ${formatHcTerminal(terminal)} has finished`,
                }),
              ),
        ),
      )

    const process: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["process"] = (terminal) =>
      Effect.gen(function* () {
        const t = yield* get(terminal)

        if (t.state !== "live")
          return t.exit_code === null || t.exit_code === undefined
            ? { running: false }
            : { running: false, exitCode: t.exit_code }

        if (!atShell(t.pid, t.foreground)) return { running: true }

        return { running: shellTypedRecently(t.labels, true, yield* Clock.currentTimeMillis, typedLaunchMs) }
      })

    const close: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["close"] = (terminal) =>
      Effect.gen(function* () {
        const { hc, address } = yield* reach(terminal)
        const t = yield* failWith(hc.call("terminal.get", { terminal: address }))

        if (t.state === "live") yield* failWith(hc.call("terminal.kill", { terminal: address }))
        yield* failWith(hc.call("terminal.rm", { terminal: address }))
      }).pipe(
        Effect.catchIf(
          (e) => e.code === "not_found",
          () => Effect.void,
        ),
      )

    const closeIfOwned = (terminal: HcTerminal, sessionId: string) =>
      get(terminal).pipe(
        Effect.flatMap((t) =>
          t.labels[LABEL.session] === sessionId && atShell(t.pid, t.foreground) ? close(terminal) : Effect.void,
        ),
        Effect.catchIf(
          (e) => e.code === "not_found",
          () => Effect.void,
        ),
      )

    const sessionTerminals: NonNullable<VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["sessionTerminals"]> = () =>
      failWith(home.call("terminal.list", { labels: { [LABEL.runtime]: KIND } })).pipe(
        Effect.map(({ terminals }) =>
          terminals.flatMap((t) => {
            const sessionId = t.labels[LABEL.session]

            if (t.state !== "live" || sessionId === undefined || sessionId === "") return []
            const terminal = hcTerminal(options.socket, t.address, options.socket)

            return [{ terminal, sessionId, close: closeIfOwned(terminal, sessionId) }]
          }),
        ),
      )

    const backToShell = (core: Core, address: string, terminal: HcTerminal) =>
      Deferred.make<void>().pipe(
        Effect.flatMap((back) => {
          const waiters = core.waiting.get(address) ?? new Set()
          core.waiting.set(address, waiters.add(back))

          return Effect.gen(function* () {
            const t = yield* failWith(core.hc.call("terminal.get", { terminal: address }))

            if (t.state !== "live")
              return yield* new RuntimeApi.RuntimeError({
                code: "not_found",
                message: `terminal ${formatHcTerminal(terminal)} has finished`,
              })

            if (atShell(t.pid, t.foreground)) return
            yield* Deferred.await(back).pipe(
              Effect.timeoutOrElse({
                duration: SHELL_WAIT,
                orElse: () =>
                  Effect.fail(
                    new RuntimeApi.RuntimeError({
                      code: "busy",
                      message: `terminal ${formatHcTerminal(terminal)} did not come back to its shell within ${Duration.format(SHELL_WAIT)}`,
                    }),
                  ),
              }),
            )
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                waiters.delete(back)

                if (waiters.size === 0 && core.waiting.get(address) === waiters) core.waiting.delete(address)
              }),
            ),
          )
        }),
      )

    const run: NonNullable<VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["run"]> = (terminal, launch) =>
      Effect.gen(function* () {
        const { hc, core, address } = yield* reach(terminal)
        yield* backToShell(core, address, terminal)
        yield* typeLine(hc, address, yield* typed(launch))
        const now = yield* Clock.currentTimeMillis
        yield* failWith(hc.call("terminal.label", { terminal: address, labels: { [LABEL.typed]: String(now) } })).pipe(
          Effect.asVoid,
        )
      })

    const present: VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["present"] = (terminal, info) => {
      const session = info[PRESENT_SESSION]
      const project = info[PRESENT_PROJECT_ID]

      if (session === undefined || session === "" || project === undefined || project === "") return Effect.void

      return Effect.all([reach(terminal), Clock.currentTimeMillis]).pipe(
        Effect.flatMap(([{ hc, address }, now]) =>
          failWith(
            hc.call("terminal.label", {
              terminal: address,
              labels: {
                [LABEL.runtime]: KIND,
                [LABEL.project]: project,
                [LABEL.session]: session,
                [LABEL.typed]: String(now),
              },
            }),
          ),
        ),
        Effect.asVoid,
      )
    }

    const leave: NonNullable<VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["leave"]> = (terminal, sessionId) =>
      Effect.gen(function* () {
        const { hc, address } = yield* reach(terminal)
        const t = yield* failWith(hc.call("terminal.get", { terminal: address }))

        if (t.labels[LABEL.session] !== sessionId) return
        yield* failWith(
          hc.call("terminal.label", {
            terminal: address,
            labels: { [LABEL.runtime]: "", [LABEL.project]: "", [LABEL.session]: "", [LABEL.typed]: "" },
          }),
        )
      })

    const attach: NonNullable<VibestPlugin.Runtime.RuntimeDefinition<HcTerminal>["attach"]> = (_target, terminal) => {
      if (terminal === undefined) return []
      const socket = terminal.socket ?? options.socket

      return ["env", `HC_SOCKET=${socket}`, "hc", "attach", terminal.address]
    }

    yield* coreAt(options.socket)

    return RuntimeApi.define({
      id: KIND,
      ...(options.name !== undefined && { name: options.name }),
      ...(options.caller !== undefined && { caller: options.caller }),
      ...(options.link !== undefined && { link: options.link }),
      ...(options.locate !== undefined && { locate: options.locate }),
      terminal: HcTerminal,
      format: formatHcTerminal,
      open,
      send,
      read,
      process,
      agentStatus,
      close,
      sessionTerminals,
      run,
      present,
      leave,
      doctor,
      attach,
      events: events.events,
      recheck: () => events.recheck,
    })
  })
