import { Effect } from "effect"

import { Secret } from "../src/secret/secret.ts"

export const inertSecret = Secret.Service.of({
  list: Effect.die("unused"),
  set: () => Effect.die("unused"),
  remove: () => Effect.die("unused"),
  known: Effect.die("unused"),
  redact: (text) => text,
  redactJson: (text) => text,
  resolve: Effect.succeed,
  read: () => Effect.die("unused"),
  write: () => Effect.die("unused"),
})
