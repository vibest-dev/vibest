import os from "node:os"

import { Kind, MACHINE_KIND_ENV, probeMachineKind } from "@vibest/server/machine/kind"
import { Effect, Layer } from "effect"

export const layer = Layer.effect(
  Kind.HostKind,
  Effect.map(
    probeMachineKind({
      platform: os.platform(),
      release: os.release(),
      envKind: process.env[MACHINE_KIND_ENV],
    }),
    (kind) => ({ kind }),
  ),
)
