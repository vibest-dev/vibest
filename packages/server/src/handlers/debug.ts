import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { HeapDump } from "../heap-dump.ts"

export const DebugHandler = HttpApiBuilder.group(VibestApi, "server.debug", (handlers) =>
  Effect.gen(function* () {
    const heap = yield* HeapDump.Service

    return handlers.handle("debug.heapDump", ({ payload }) =>
      Effect.gen(function* () {
        const c = yield* Caller

        if (!Predicate.isTagged(c, "Cli"))
          return yield* new Forbidden({
            method: "debug.heapDump",
            message: "only the user writes a heap snapshot of vibestd (vibest server heap-dump); an agent may not",
          })

        return yield* heap.write(payload.path)
      }),
    )
  }),
)
