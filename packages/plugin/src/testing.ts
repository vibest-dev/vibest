import { canonicalTarget } from "@vibest/schema/terminal"
import {
  Cause,
  Duration,
  Effect,
  Exit,
  Option,
  Predicate,
  Ref,
  Schema,
  Stream,
  type FileSystem,
  type Path,
  type Scope,
} from "effect"

import type { Environment, EnvironmentHooks, EnvironmentNote, PluginOptions } from "./builtin/index.ts"
import type { Plugin } from "./builtin/plugin.ts"
import type * as Runtime from "./builtin/runtime.ts"

class ContractFailure extends Schema.TaggedError<ContractFailure>()("ContractFailure", {
  member: Schema.String,
  message: Schema.String,
}) {}

type ContractError = ContractFailure | Runtime.RuntimeError

const fail = (member: string, message: string) => new ContractFailure({ member, message: `runtime ${message}` })
const that = (member: string, ok: boolean, message: string) => (ok ? Effect.void : Effect.fail(fail(member, message)))

const until = <A, E, R>(
  member: string,
  read: Effect.Effect<A, E, R>,
  ready: (value: A) => boolean,
  what: string,
  timeout: Duration.Duration,
) =>
  Effect.gen(function* () {
    const deadline = Date.now() + Duration.toMillis(timeout)

    for (;;) {
      const value = yield* read

      if (ready(value)) return value

      if (Date.now() >= deadline) return yield* Effect.fail(fail(member, `${what} within ${Duration.format(timeout)}`))
      yield* Effect.sleep("100 millis")
    }
  })

interface ContractOptions {
  readonly cwd: string
  readonly timeout?: Duration.Input
  readonly reportsProgramExit?: boolean
}

export const runtimeContract = (
  runtime: Runtime.RuntimeDefinition,
  options: ContractOptions,
): Effect.Effect<void, ContractError, Scope.Scope | FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const timeout = Duration.fromInputUnsafe(options.timeout ?? "15 seconds")
    const marker = `vbt-contract-${Math.random().toString(16).slice(2, 8)}`
    const ran = (word: string) => `printf 'vbt-%s-${word}\n' "$VBT_CONTRACT"`

    const shown = yield* runtime.status()
    yield* that(
      "status",
      shown.status === "online" || shown.status === "offline" || shown.status === "blocked",
      `reported a status that is not one of online, offline, blocked: ${JSON.stringify(shown)}`,
    )

    const seen = yield* Ref.make<ReadonlyArray<Runtime.RuntimeEvent>>([])
    yield* runtime.events.pipe(
      Stream.runForEach((event) => Ref.update(seen, (events) => [...events, event])),
      Effect.forkScoped,
      Effect.catchCause(() => Effect.void),
    )

    const format = (t: Runtime.Terminal) => runtime.format?.(t) ?? canonicalTarget(t)

    const exitedFor = (terminal: Runtime.Terminal, what: string) => {
      const targetKey = canonicalTarget(terminal)

      return until(
        "events",
        Ref.get(seen),
        (events) => events.some((event) => event.type === "exited" && canonicalTarget(event.terminal) === targetKey),
        `emitted no exited event for ${what} ${format(terminal)}`,
        timeout,
      )
    }

    const [first] = yield* until("events", Ref.get(seen), (events) => events.length > 0, "emitted no event", timeout)
    yield* that("events", first?.type === "reset", `began with ${JSON.stringify(first)} instead of a reset event`)

    const terminal = yield* runtime.open({
      directory: options.cwd,
      cwd: options.cwd,
      launch: { argv: ["/bin/sh"], env: { VBT_CONTRACT: marker } },
      label: `vibest contract ${marker}`,
    })

    yield* that(
      "open",
      Object.keys(terminal).length > 0 &&
        Object.values(terminal).every((value) => Predicate.isString(value) && value !== "") &&
        format(terminal) !== "",
      `returned an invalid terminal target: ${JSON.stringify(terminal)}`,
    )

    yield* runtime.send(terminal, { text: ran("sent") })
    yield* until(
      "send",
      runtime.read(terminal, 40),
      (out) => out.includes(`vbt-${marker}-sent`),
      "did not run and submit the text sent without keys",
      timeout,
    )

    yield* runtime.send(terminal, {
      text: `${ran("one")}\nprintf 'vbt-%s-%s\\n' "$VBT_CONTRACT" 'q"uo$te \\ end'`,
    })
    yield* until(
      "send",
      runtime.read(terminal, 40),
      (out) => out.includes(`vbt-${marker}-one`) && out.includes(`vbt-${marker}-q"uo$te \\ end`),
      "did not deliver multiline text with quotes, $ and \\ intact",
      timeout,
    )

    yield* runtime.send(terminal, { text: "sleep 60" })
    yield* until(
      "process",
      runtime.process(terminal),
      (state) => state.running,
      "did not report the program running while it still sleeps",
      timeout,
    )

    if (runtime.agentStatus !== undefined) {
      const state = yield* runtime
        .agentStatus(terminal)
        .pipe(
          Effect.catchTag("RuntimeError", (e) =>
            e.code === "not_found" ? Effect.succeed("absent" as const) : Effect.fail(e),
          ),
        )

      yield* that(
        "state",
        state === "absent" ||
          state === "idle" ||
          state === "working" ||
          state === "blocked" ||
          state === "done" ||
          state === "error" ||
          state === "unknown",
        `reported a state that is not one of idle, working, blocked, done, error, unknown: ${JSON.stringify(state)}`,
      )
    }

    if (runtime.harnessSessionId !== undefined) {
      const harnessSessionId = yield* runtime.harnessSessionId(terminal)
      yield* that(
        "harnessSessionId",
        harnessSessionId === null || Predicate.isString(harnessSessionId),
        `returned something other than a harness session id or null: ${JSON.stringify(harnessSessionId)}`,
      )
    }

    if (runtime.present !== undefined) yield* runtime.present(terminal, { contract: marker })

    if (runtime.attach !== undefined) {
      const argv = runtime.attach(undefined)
      yield* that(
        "attach",
        argv.every((part) => Predicate.isString(part) && part !== ""),
        "returned something other than a non-empty argv",
      )
    }

    yield* runtime.send(terminal, { keys: ["ctrl+c"] })
    yield* runtime.send(terminal, { text: ran("free") })
    yield* until(
      "send",
      runtime.read(terminal, 40),
      (out) => out.includes(`vbt-${marker}-free`),
      "did not stop the sleeping program with the key ctrl+c",
      timeout,
    )

    const ended = yield* runtime.open({
      directory: options.cwd,
      cwd: options.cwd,
      launch: { argv: ["/bin/sh", "-c", "exit 3"], env: { VBT_CONTRACT: marker } },
      label: `vibest contract ${marker} exit`,
    })

    const gone = yield* until(
      "process",
      runtime.process(ended).pipe(Effect.exit),
      (exit) => {
        if (Exit.isFailure(exit)) {
          const error = Cause.squash(exit.cause)

          return Predicate.hasProperty(error, "code") && error.code === "not_found"
        }

        return !exit.value.running
      },
      "did not report the exited program not running",
      timeout,
    )

    if (options.reportsProgramExit !== false) yield* exitedFor(ended, "the program that exited on its own in")

    if (Exit.isSuccess(gone) && gone.value.exitCode !== undefined)
      yield* that(
        "process",
        gone.value.exitCode === 3,
        `reported exit code ${gone.value.exitCode} for a program that ran exit 3`,
      )

    if (runtime.run !== undefined && Exit.isSuccess(gone)) {
      yield* runtime.run(ended, { argv: ["/bin/sh", "-c", ran("again")], env: { VBT_CONTRACT: marker } })
      yield* until(
        "run",
        runtime.read(ended, 40),
        (out) => out.includes(`vbt-${marker}-again`),
        "did not run the command in the terminal whose program ended",
        timeout,
      )
    }

    if (Exit.isSuccess(gone)) yield* runtime.close(ended)

    yield* runtime.close(terminal)
    yield* exitedFor(terminal, "the closed terminal")

    yield* until(
      "process",
      runtime.process(terminal).pipe(Effect.flip, Effect.option),
      (found) => Option.isSome(found) && found.value.code === "not_found",
      `kept answering process for the closed terminal ${format(terminal)} instead of not_found`,
      Duration.fromInputUnsafe("5 seconds"),
    )
  }).pipe(Effect.asVoid)

export const environmentHooks = (
  plugin: Plugin,
  options: PluginOptions = {},
): Effect.Effect<
  {
    readonly runtimes: ReadonlyArray<Runtime.RuntimeDefinition>
    readonly fire: (
      hook: keyof EnvironmentHooks,
      event: Environment.Info,
      runtime?: string,
    ) => Effect.Effect<ReadonlyArray<EnvironmentNote>>
  },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const runtimes: Array<Runtime.RuntimeDefinition> = []

    const hooks: Array<{
      readonly name: string
      readonly runtime: string | undefined
      readonly callback: (event: Environment.Info) => Effect.Effect<ReadonlyArray<EnvironmentNote> | void>
    }> = []

    const editor: Runtime.RuntimeEditor = {
      add: (definition) => {
        const at = runtimes.findIndex((existing) => existing.id === definition.id)

        if (at === -1) runtimes.push(definition)
        else runtimes[at] = definition
      },
    }

    const registration = { dispose: Effect.void }
    yield* plugin.effect({
      options,
      failed: () => undefined,
      agent: { hook: () => Effect.succeed(registration), transform: () => Effect.succeed(registration) },
      tool: { hook: () => Effect.succeed(registration) },
      environment: {
        hook: (name, callback, hookOptions) =>
          name === "connect.after" || name === "remove.after"
            ? Effect.sync(() => {
                hooks.push({ name, runtime: hookOptions?.runtime, callback })

                return registration
              })
            : Effect.die(new Error(`unsupported hook environment.${String(name)}`)),
      },
      runtime: { transform: (f) => Effect.sync(() => (f(editor), registration)) },
      harness: { transform: () => Effect.succeed(registration) },
      subscription: { report: () => Effect.void },
      event: { subscribe: () => Stream.empty },
      session: {
        hook: () => Effect.succeed(registration),
        list: () => Effect.succeed([]),
        get: () => Effect.succeed(undefined),
        status: () => Effect.succeed(undefined),
        sentIn: () => Effect.succeed(0),
        send: () => Effect.void,
        stop: () => Effect.succeed(false),
      },
    })

    return {
      runtimes,
      fire: (hook, input, runtime) =>
        Effect.gen(function* () {
          const notes: Array<EnvironmentNote> = []

          for (const entry of hooks)
            if (
              entry.name === hook &&
              (runtime === undefined || entry.runtime === undefined || entry.runtime === runtime)
            )
              notes.push(...((yield* entry.callback(Object.freeze({ ...input }))) ?? []))

          return notes
        }),
    }
  })
