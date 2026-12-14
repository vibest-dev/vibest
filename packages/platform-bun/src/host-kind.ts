import os from "node:os"

import { Kind, probeEnvironmentKind } from "@vibest/server/environment/kind"
import { Effect, Layer } from "effect"

export const layer = Layer.effect(
  Kind.HostKind,
  Effect.map(probeEnvironmentKind({ platform: os.platform(), release: os.release() }), (kind) => ({ kind })),
)
