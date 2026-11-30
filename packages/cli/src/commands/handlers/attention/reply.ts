import { Effect } from "effect"

import { json, vibest } from "../../../caller.ts"
import { Runtime } from "../../../framework/runtime.ts"
import { input } from "../../../input.ts"
import { Commands } from "../../commands.ts"

export default Runtime.handler(Commands.commands.attention.commands.reply, (o) =>
  Effect.gen(function* () {
    const message = yield* input(o.message, "message")

    yield* json(
      yield* vibest((client) =>
        client["server.attention"]["attention.reply"]({ params: { ref: o.id }, payload: { message } }),
      ),
    )
  }),
)
