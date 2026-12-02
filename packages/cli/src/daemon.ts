import * as Logging from "@vibest/client/logging"
import { Forbidden } from "@vibest/protocol/errors"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import * as Daemon from "@vibest/server/daemon"
import { HANDOFF_ENV } from "@vibest/server/server"
import { Cause, Config, Console, Effect, Exit, FileSystem, Option, Predicate, type Runtime } from "effect"

import * as Platform from "#platform"

import { materializeEmbedded } from "./embedded-assets.ts"
import { updater } from "./update-check.ts"
import { VERSION } from "./version.ts"

type DaemonMode =
  | { readonly kind: "foreground"; readonly handoff: boolean; readonly logLevel?: string }
  | { readonly kind: "import-check"; readonly logLevel?: string }

const parseDaemonArgs = (argv: ReadonlyArray<string>): DaemonMode | undefined => {
  const positionals: Array<string> = []
  let foreground = false
  let handoff = false
  let logLevel: string | undefined
  let afterDoubleDash = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!

    if (afterDoubleDash) {
      positionals.push(arg)
    } else if (arg === "--") {
      afterDoubleDash = true
    } else if (arg === "--foreground") {
      foreground = true
    } else if (arg === "--import") {
      handoff = true
    } else if (arg === "--log-level") {
      const next = argv[i + 1]

      if (next === undefined) return undefined
      logLevel = next
      i++
    } else if (arg.startsWith("--log-level=")) {
      logLevel = arg.slice("--log-level=".length)
    } else if (arg.startsWith("-")) {
      return undefined
    } else {
      positionals.push(arg)
    }
  }

  if (positionals.length === 1 && positionals[0] === "daemon" && foreground) {
    return { kind: "foreground", handoff, ...(logLevel !== undefined && { logLevel }) }
  }

  if (
    positionals.length === 2 &&
    positionals[0] === "daemon" &&
    positionals[1] === "import-check" &&
    !foreground &&
    !handoff
  ) {
    return { kind: "import-check", ...(logLevel !== undefined && { logLevel }) }
  }

  return undefined
}

const userOnlyRefusal = (command: string, sessionId: string) =>
  [
    `an agent may not run vibest ${command}; ask the user to.`,
    `This shell carries agent session ${sessionId}.`,
    `If you are the user, run it as env -u VIBEST_SESSION_ID vibest ${command}, or open a terminal that was not started from an agent.`,
  ].join(" ")

const userOnly = (command: string) =>
  Config.option(Config.String("VIBEST_SESSION_ID")).pipe(
    Effect.orDie,
    Effect.flatMap((value) => {
      const sessionId = Option.getOrUndefined(value) || undefined

      return sessionId !== undefined
        ? Effect.fail(new Forbidden({ method: command, message: userOnlyRefusal(command, sessionId) }))
        : Effect.void
    }),
  )

const printFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.void
      const error = Cause.findErrorOption(cause)

      if (Option.isNone(error)) return Console.error(Cause.pretty(cause))
      const e = error.value

      if (!Predicate.hasProperty(e, "_tag")) return Console.error(String(e))
      const { _tag } = e
      const message = Predicate.hasProperty(e, "message") ? e.message : undefined

      return Console.error(message ? `${_tag}: ${message}` : _tag)
    }),
  )

const teardown: Runtime.Teardown = (exit, onExit) => {
  if (Exit.isSuccess(exit)) return onExit(0)

  if (Cause.hasInterruptsOnly(exit.cause)) return onExit(130)
  onExit(1)
}

const replacements = [...Platform.replacements, Platform.app({ version: VERSION }), Platform.updateCheck(updater)]

const runForeground = (handoff: boolean) =>
  userOnly("daemon").pipe(
    Effect.andThen(
      Effect.gen(function* () {
        const layout = yield* Layout
        delete process.env[HANDOFF_ENV]

        const harnesses = yield* Config.String("VIBEST_HARNESSES").pipe(Config.withDefault(""), Effect.orDie)
        const fs = yield* FileSystem.FileSystem
        const overridden = harnesses !== "" && (yield* fs.exists(harnesses).pipe(Effect.orElseSucceed(() => false)))

        if (harnesses && !overridden) {
          yield* Effect.logWarning(`ignoring VIBEST_HARNESSES=${harnesses}: the directory does not exist`)
          delete process.env.VIBEST_HARNESSES
        }

        if (!overridden) yield* Effect.sync(() => materializeEmbedded(layout.home))
        yield* Console.log(`vibestd log: ${layout.log}`)
        yield* Platform.captureDaemonLog(layout.log)
        yield* Platform.restoreNormalJitPolicy

        return yield* Daemon.run(Platform.daemon, replacements, { handoff })
      }),
    ),
  )

const runImportCheck = userOnly("daemon import-check").pipe(Effect.andThen(Daemon.checkImport(Platform.daemon)))

export const runDaemonMain = (argv: ReadonlyArray<string> = process.argv.slice(2)) => {
  const mode = parseDaemonArgs(argv)

  if (mode === undefined) {
    process.stderr.write("vibestd accepts only `daemon --foreground [--import]` and `daemon import-check`\n")
    process.exitCode = 2

    return
  }

  if (mode.logLevel !== undefined) {
    process.env.VIBEST_LOG_LEVEL = mode.logLevel
  }

  const program = Effect.gen(function* () {
    if (mode.kind === "foreground") return yield* runForeground(mode.handoff)

    return yield* runImportCheck
  }).pipe(
    printFailure,
    Effect.provideService(EmbeddedAssets, materializeEmbedded),
    Effect.provide(Layout.layer),
    Effect.provide(Logging.layer),
    Effect.provideService(VibestCommand, Platform.selfCommand),
    Effect.provide(Platform.services),
  )

  Platform.runMain(program, { disableErrorReporting: true, teardown })
}
