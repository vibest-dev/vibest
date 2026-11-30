import { Effect, Option } from "effect"

import { json, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.task.commands.create, (o) =>
  vibest((client) =>
    client["server.task"]["task.create"]({
      payload: {
        title: o.title,
        ...Option.match(o.status, { onNone: () => ({}), onSome: (status) => ({ status }) }),
        sessions: [...o.session],
        artifacts: [...o.artifact],
      },
    }),
  ).pipe(Effect.flatMap(json)),
)
