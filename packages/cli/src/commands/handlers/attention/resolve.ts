import { Effect, Option } from "effect"

import { json, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.attention.commands.resolve, (o) =>
  vibest((client) =>
    client["server.attention"]["attention.resolve"]({
      payload: {
        ...Option.match(o.id, { onNone: () => ({}), onSome: (id) => ({ id }) }),
        ...(o.all && { all: true }),
      },
    }),
  ).pipe(Effect.flatMap(json)),
)
