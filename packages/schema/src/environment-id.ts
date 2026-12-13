import { Schema } from "effect"

import { UUID_V4 } from "./id-form.ts"

export const Id = Schema.String.check(Schema.isPattern(UUID_V4)).pipe(
  Schema.brand("Environment.Id"),
  Schema.annotate({ identifier: "EnvironmentId" }),
)

export type Id = typeof Id.Type

const EnvironmentNamePattern = /^(?!\.\.?$)[A-Za-z0-9._-]+$/u

export const Name = Schema.String.check(Schema.isPattern(EnvironmentNamePattern)).pipe(Schema.brand("Environment.Name"))

export type Name = typeof Name.Type
