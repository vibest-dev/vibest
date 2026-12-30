import type { Session } from "@vibest/schema/session"
import { Option, Schema } from "effect"

import { readStored, writeStored } from "../storage"

export type KeptModel = Pick<Session.Info, "provider" | "model" | "variant">

const StoredModel = Schema.Struct({
  provider: Schema.NullOr(Schema.String),
  model: Schema.String,
  variant: Schema.NullOr(Schema.String),
})

const decodeModels = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, StoredModel)))

const NAME = "session-models"

const MAX_KEPT = 100

const kept = new Map<string, KeptModel>(Object.entries(Option.getOrElse(decodeModels(readStored(NAME)), () => ({}))))

export const rememberedModel = (key: string): KeptModel | null => kept.get(key) ?? null

export const rememberModel = (key: string, session: KeptModel): void => {
  if (session.model === null) return

  const before = kept.get(key)

  if (before?.model === session.model && before.provider === session.provider && before.variant === session.variant)
    return

  kept.delete(key)
  kept.set(key, { provider: session.provider, model: session.model, variant: session.variant })

  while (kept.size > MAX_KEPT) {
    const oldest = kept.keys().next().value

    if (oldest === undefined) break
    kept.delete(oldest)
  }

  writeStored(NAME, JSON.stringify(Object.fromEntries(kept)))
}
