import os from "node:os"

import { setting } from "@vibest/schema/config-file"
import { Kind, probeMachineKind } from "@vibest/server/machine/kind"
import { Effect, Layer, Schema } from "effect"

export const layer = Layer.effect(
  Kind.HostKind,
  Effect.gen(function* () {
    const configured = yield* setting("machineKind", (text) =>
      Schema.decodeUnknownSync(Schema.Json)(Bun.JSONC.parse(text)),
    )

    return { kind: configured ?? (yield* probeMachineKind({ platform: os.platform(), release: os.release() })) }
  }),
)
