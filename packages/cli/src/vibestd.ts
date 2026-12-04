import { Logging } from "@vibest/client/logging"
import { Forbidden } from "@vibest/protocol/errors"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import * as Serve from "@vibest/server/serve"
import { Cause, Config, Console, Effect, Exit, FileSystem, Layer, Option, Predicate, type Runtime } from "effect"

import * as Platform from "#platform"

import { materializeEmbedded } from "./embedded-assets.ts"
import { updater } from "./update-check.ts"
import { VERSION } from "./version.ts"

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

const runForeground = () =>
  userOnly("server start").pipe(
    Effect.andThen(
      Effect.gen(function* () {
        const layout = yield* Layout

        const harnesses = yield* Config.String("VIBEST_HARNESSES").pipe(Config.withDefault(""), Effect.orDie)
        const fs = yield* FileSystem.FileSystem
        const overridden = harnesses !== "" && (yield* fs.exists(harnesses).pipe(Effect.orElseSucceed(() => false)))

        if (harnesses && !overridden)
          yield* Effect.logWarning(`ignoring VIBEST_HARNESSES=${harnesses}: the directory does not exist`)

        if (!overridden) yield* Effect.sync(() => materializeEmbedded(layout.home))
        yield* Console.log(`vibestd log: ${layout.log}`)
        yield* Platform.restoreNormalJitPolicy

        return yield* Serve.run(Platform.server, replacements)
      }),
    ),
  )

const serverLog = Layer.unwrap(
  Effect.gen(function* () {
    return Logging.layer((yield* Layout).log)
  }),
)

const startedByAnOlderVibest = (argv: ReadonlyArray<string>) =>
  argv.length === 2 && argv[0] === "daemon" && argv[1] === "--foreground"

export const runVibestd = (argv: ReadonlyArray<string> = process.argv.slice(2)) => {
  if (argv.length > 0 && !startedByAnOlderVibest(argv)) {
    process.stderr.write("vibestd takes no arguments; start it with vibest server start\n")
    process.exitCode = 2

    return
  }

  const program = runForeground().pipe(
    printFailure,
    Effect.provideService(EmbeddedAssets, materializeEmbedded),
    Effect.provide(serverLog),
    Effect.provide(Layout.layer),
    Effect.provideService(VibestCommand, Platform.selfCommand),
    Effect.provide(Platform.services),
  )

  Platform.runMain(program, { disableErrorReporting: true, teardown })
}
