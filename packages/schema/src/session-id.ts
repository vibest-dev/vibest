import { Schema } from "effect"

import { generatedBody, qualified } from "./id-form.ts"

export const Id = Schema.String.check(Schema.isPattern(qualified(generatedBody("ses")))).pipe(
  Schema.brand("Session.Id"),
)

export type Id = typeof Id.Type

export const Reference = Schema.String.check(Schema.isPattern(qualified("ses_[0-9A-Za-z]{1,26}"))).pipe(
  Schema.brand("Session.Reference"),
)

export type Reference = typeof Reference.Type
