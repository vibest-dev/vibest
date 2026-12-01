import { Effect } from "effect"

import { json, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.task.commands.get, (o) =>
  vibest((client) => client["server.task"]["task.get"]({ params: { ref: o.task } })).pipe(Effect.flatMap(json)),
)
