import { Effect, Option } from "effect"

import { json, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.attention.commands.open, (o) =>
  vibest((client) =>
    client["server.attention"]["attention.open"]({
      payload: {
        summary: o.summary,
        ...Option.match(o.task, { onNone: () => ({}), onSome: (task) => ({ task }) }),
      },
    }),
  ).pipe(Effect.flatMap(json)),
)
