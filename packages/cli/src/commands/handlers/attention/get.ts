import { Effect } from "effect"

import { json, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.attention.commands.get, (o) =>
  vibest((client) => client["server.attention"]["attention.get"]({ params: { ref: o.id } })).pipe(Effect.flatMap(json)),
)
