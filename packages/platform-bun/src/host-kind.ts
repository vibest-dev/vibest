import os from "node:os"

import { Kind, probeMachineKind } from "@vibest/server/machine/kind"
import { Effect, Layer } from "effect"

export const layer = Layer.effect(
  Kind.HostKind,
  Effect.map(probeMachineKind({ platform: os.platform(), release: os.release() }), (kind) => ({ kind })),
)
