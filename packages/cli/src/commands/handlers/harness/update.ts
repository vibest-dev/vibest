import { Console, Effect, Option } from "effect"

import { userOnly, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { updateHarnesses } from "../../../onboard.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.harness.commands.update, (o) =>
  Effect.gen(function* () {
    yield* userOnly("harness update")

    yield* vibest((client) =>
      Effect.gen(function* () {
        const targets = yield* updateHarnesses(client, Option.getOrUndefined(o.harness))

        if (targets.length === 0) yield* Console.log("Every installed harness meets its minimum version.")
      }),
    )
  }),
)
