import { Console, Effect, Option } from "effect"

import { userOnly, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { setupHarnesses } from "../../../onboard.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.harness.commands.setup, (o) =>
  Effect.gen(function* () {
    yield* userOnly("harness setup")
    const only = Option.getOrUndefined(o.harness)

    yield* vibest((client) =>
      Effect.gen(function* () {
        const { plans } = yield* setupHarnesses(client, only)

        if (plans.length === 0) yield* Console.log(`${only ?? "Every installed harness"} needs no setup.`)
      }),
    )
  }),
)
