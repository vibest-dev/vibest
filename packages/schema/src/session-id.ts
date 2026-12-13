import { Schema } from "effect"

import { Id as EnvironmentId } from "./environment-id.ts"
import { generatedId } from "./id-form.ts"

export const Id = Schema.String.check(Schema.isPattern(generatedId("ses"))).pipe(Schema.brand("Session.Id"))

export type Id = typeof Id.Type

export const Ref = Schema.Struct({ environmentId: EnvironmentId, sessionId: Id }).annotate({
  identifier: "SessionRef",
})

export type Ref = typeof Ref.Type

export const Prefix = /^ses_[0-9A-Za-z]{1,26}$/u

export const Selector = Schema.String.check(Schema.isPattern(Prefix)).pipe(Schema.brand("Session.Selector"))

export type Selector = typeof Selector.Type
