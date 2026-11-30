import { Effect } from "effect"

import { json, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.attention.commands.list, (o) =>
  vibest((client) => client["server.attention"]["attention.list"]({ query: { all: o.all } })).pipe(
    Effect.flatMap(json),
  ),
)
