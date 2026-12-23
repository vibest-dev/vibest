import { Schema } from "effect"

import { LocalPath } from "./local-path.ts"

export * as Debug from "./debug.ts"

export const HeapDumpInput = Schema.Struct({
  path: Schema.optional(LocalPath).annotate({
    description:
      "Absolute path of the snapshot file on this machine; it must not exist yet. Defaults to $VIBEST_HOME/heap/vibestd-<UTC time>.heapsnapshot.",
  }),
}).annotate({ identifier: "DebugHeapDumpInput" })

export const HeapDump = Schema.Struct({ path: Schema.String }).annotate({ identifier: "DebugHeapDump" })
