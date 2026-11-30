import { Effect } from "effect"

import { json, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.harness.commands.usage, () =>
  vibest((client) => client["server.subscription"]["subscription.list"]().pipe(Effect.flatMap(json))),
)
