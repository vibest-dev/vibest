import { LocalPath } from "@vibest/schema/local-path"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { HeapSnapshotExists, HeapSnapshotUnwritable, InvalidRequestError } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.debug").add(
  HttpApiEndpoint.post("debug.heapDump", "/api/debug/heap-dump", {
    payload: Schema.Struct({
      path: Schema.optional(LocalPath).annotate({
        description:
          "Path of the snapshot file on this machine; it must not exist yet. Defaults to $VIBEST_HOME/heap/vibestd-<UTC time>.heapsnapshot.",
      }),
    }),
    success: Schema.Struct({ path: Schema.String }),
    error: [InvalidRequestError, HeapSnapshotExists, HeapSnapshotUnwritable],
  }).pipe(
    described("Write a heap snapshot", "agent", {
      description:
        "Write vibestd's JavaScript heap snapshot in V8's format (Chrome DevTools, Memory, Load) to a new owner-only file and return its path once the file is complete. vibestd answers no request while the snapshot is taken (2 to 4 seconds and 1.3 GB of extra memory for a 100 MB heap): agents' tool calls are refused and a turn can be marked lost meanwhile, so take it while agents are idle. The snapshot can hold credentials, prompts and file contents.",
    }),
  ),
)

export type DebugEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const DebugGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({ title: "debug", description: "Diagnostics of vibestd itself, such as a heap snapshot" }),
  )
