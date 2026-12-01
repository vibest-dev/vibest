import { Effect, Option } from "effect"

import { json, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.task.commands.list, (o) =>
  vibest((client) => client["server.task"]["task.list"]({ query: { status: Option.getOrUndefined(o.status) } })).pipe(
    Effect.flatMap(json),
  ),
)
