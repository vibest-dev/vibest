import { Schema } from "effect"

import { SessionId, SessionReference } from "./id.ts"

export const Id = SessionId.pipe(Schema.brand("Session.Id"))

export type Id = typeof Id.Type

export const Reference = SessionReference.pipe(Schema.brand("Session.Reference"))

export type Reference = typeof Reference.Type
