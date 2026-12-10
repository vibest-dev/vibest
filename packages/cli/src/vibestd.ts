import { Logging } from "@vibest/client/logging"
import { Forbidden } from "@vibest/protocol/errors"
import { setting } from "@vibest/schema/config-file"
import { Rendered, renderError } from "@vibest/schema/guided-error"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import * as Serve from "@vibest/server/serve"
import { Cause, Config, Console, Effect, Exit, FileSystem, Layer, Option, type Runtime, Schema } from "effect"

import * as Platform from "#platform"

import { materializeEmbedded } from "./embedded-assets.ts"
import { updater } from "./update-check.ts"
import { VERSION } from "./version.ts"

const userOnlyRefusal = (command: string, sessionId: string) =>
  `an agent may not run vibest ${command}. This shell carries agent session ${sessionId}`

const userOnly = (command: string) =>
  Config.option(Config.String("VIBEST_SESSION_ID")).pipe(
    Effect.orDie,
    Effect.flatMap((value) => {
      const sessionId = Option.getOrUndefined(value) || undefined

      return sessionId !== undefined
        ? Effect.fail(
            new Forbidden({
              method: `vibest ${command}`,
              message: userOnlyRefusal(command, sessionId),
              actionBy: "user",
            }),
          )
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

      return Console.error(
        Option.match(Schema.decodeUnknownOption(Rendered)(e), { onNone: () => String(e), onSome: renderError }),
      )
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

        const harnesses = yield* Config.String("VIBEST_HARNESSES_DIR").pipe(Config.withDefault(""), Effect.orDie)
        const fs = yield* FileSystem.FileSystem
        const overridden = harnesses !== "" && (yield* fs.exists(harnesses).pipe(Effect.orElseSucceed(() => false)))

        if (harnesses && !overridden)
          yield* Effect.logWarning(`ignoring VIBEST_HARNESSES_DIR=${harnesses}: the directory does not exist`)

        if (!overridden) yield* Effect.sync(() => materializeEmbedded(layout.home))
        yield* Console.log(`vibestd log: ${layout.log}`)

        return yield* Serve.run(Platform.server, replacements)
      }),
    ),
  )

const serverLog = Layer.unwrap(
  Effect.gen(function* () {
    return Logging.layer((yield* Layout).log, yield* setting("logLevel", Platform.parseJsonc))
  }),
)

export const runVibestd = (argv: ReadonlyArray<string> = process.argv.slice(2)) => {
  if (argv.length > 0) {
    process.stderr.write("vibestd takes no arguments; start it with vibest server start\n")
    process.exitCode = 2

    return
  }

  const program = runForeground().pipe(
    Effect.provideService(EmbeddedAssets, materializeEmbedded),
    Effect.provide(serverLog),
    Effect.provide(Layout.layer),
    Effect.provideService(VibestCommand, Platform.selfCommand),
    printFailure,
    Effect.provide(Platform.services),
  )

  Platform.runMain(program, { disableErrorReporting: true, teardown })
}
