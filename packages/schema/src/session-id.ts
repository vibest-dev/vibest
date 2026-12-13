import { Schema } from "effect"

import { generatedBody, generatedId, qualified } from "./id-form.ts"
import { sessionSlot } from "./session-edit.ts"

export const WireExact = sessionSlot(Schema.String.check(Schema.isPattern(qualified(generatedBody("ses")))))

export type WireExact = typeof WireExact.Type

export const Id = Schema.String.check(Schema.isPattern(generatedId("ses"))).pipe(Schema.brand("Session.Id"))

export type Id = typeof Id.Type

export const Reference = sessionSlot(Schema.String.check(Schema.isPattern(qualified("ses_[0-9A-Za-z]{1,26}")))).pipe(
  Schema.brand("Session.Reference"),
)

export type Reference = typeof Reference.Type
