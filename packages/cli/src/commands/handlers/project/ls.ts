import { Effect } from "effect"

import { json, userOnly, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.project.commands.ls, (o) =>
  Effect.gen(function* () {
    yield* userOnly("project ls")
    yield* json(yield* vibest((client) => client["server.project"]["project.list"]({ query: { all: o.all } })))
  }),
)
