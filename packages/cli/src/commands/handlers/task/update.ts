import { Effect, Option } from "effect"

import { json, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.task.commands.update, (o) =>
  vibest((client) =>
    client["server.task"]["task.update"]({
      params: { ref: o.task },
      payload: {
        ...Option.match(o.title, { onNone: () => ({}), onSome: (title) => ({ title }) }),
        ...Option.match(o.status, { onNone: () => ({}), onSome: (status) => ({ status }) }),
        addSessions: [...o.addSession],
        removeSessions: [...o.removeSession],
        addArtifacts: [...o.addArtifact],
        removeArtifacts: [...o.removeArtifact],
      },
    }),
  ).pipe(Effect.flatMap(json)),
)
