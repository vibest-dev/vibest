import { Logging } from "@vibest/client/logging"
import { Rendered, renderError } from "@vibest/schema/guided-error"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import * as Serve from "@vibest/server/serve"
import { Cause, Console, Effect, Exit, Layer, Option, type Runtime, Schema } from "effect"

import * as Platform from "#platform"

import { materializeEmbedded } from "./embedded-assets.ts"
import { updater } from "./update-check.ts"
import { VERSION } from "./version.ts"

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
  Effect.gen(function* () {
    const layout = yield* Layout

    yield* Effect.sync(() => materializeEmbedded(layout.home))
    yield* Console.log(`vibestd log: ${layout.log}`)

    return yield* Serve.run(Platform.server, replacements)
  })

const serverLog = Layer.unwrap(
  Effect.gen(function* () {
    return Logging.layer((yield* Layout).log)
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
