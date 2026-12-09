import { VibestApi } from "@vibest/protocol/api"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { HeapDump } from "../heap-dump.ts"

export const DebugHandler = HttpApiBuilder.group(VibestApi, "server.debug", (handlers) =>
  Effect.gen(function* () {
    const heap = yield* HeapDump.Service

    return handlers.handle("debug.heapDump", ({ payload }) => heap.write(payload.path))
  }),
)
