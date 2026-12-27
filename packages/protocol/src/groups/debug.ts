import { Debug } from "@vibest/schema/debug"
import { HttpApiEndpoint } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { HeapSnapshotExists, HeapSnapshotUnwritable } from "../errors.ts"

export const DebugGroup = callerGroup(
  "debug",
  "Diagnostics of vibestd itself, such as a heap snapshot",
  HttpApiEndpoint.post("debug.heapDump", "/api/debug/heap-dump", {
    payload: Debug.HeapDumpInput,
    success: Debug.HeapDump,
    error: [HeapSnapshotExists, HeapSnapshotUnwritable],
  }).pipe(
    described("Write a heap snapshot", "agent", {
      here: "process",
      description:
        "Write vibestd's JavaScript heap snapshot in V8's format (Chrome DevTools, Memory, Load) to a new owner-only file and return its path once the file is complete. vibestd answers no request while the snapshot is taken (2 to 4 seconds and 1.3 GB of extra memory for a 100 MB heap): agents' tool calls are refused and a turn can be marked lost meanwhile, so take it while agents are idle. The snapshot can hold credentials, prompts and file contents.",
    }),
  ),
)
