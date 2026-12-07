import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden, InvalidRequestError, UnknownError } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.debug").add(
  HttpApiEndpoint.post("debug.heapDump", "/api/debug/heap-dump", {
    payload: Schema.Struct({
      path: Schema.optional(Schema.String).annotate({
        description:
          "Absolute path of the snapshot file on this machine; it must not exist yet. Defaults to $VIBEST_HOME/heap/vibestd-<UTC time>.heapsnapshot.",
      }),
    }),
    success: Schema.Struct({ path: Schema.String }),
    error: [Forbidden, InvalidRequestError, UnknownError],
  }).pipe(
    described("Write a heap snapshot", "cli", {
      description:
        "Write vibestd's JavaScript heap snapshot (Bun's JSON format) to a new owner-only file and return its path once the file is complete. Pauses vibestd while the heap serializes and briefly costs extra memory. The snapshot can hold credentials, prompts and file contents.",
    }),
  ),
)

export type DebugEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const DebugGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "debug" }))
