import { SessionRef } from "@vibest/schema/terminal"
import { Schema, SchemaTransformation } from "effect"

export const BooleanFromQuery = Schema.Literals(["true", "false"]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (s) => s === "true",
      encode: (b) => (b ? "true" : "false"),
    }),
  ),
)

export const IntFromQuery = Schema.FiniteFromString.check(Schema.isInt())

export const NonNegativeIntFromQuery = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))

export const SessionEdge = Schema.Struct({
  from: SessionRef,
  to: SessionRef,
})

export type SessionEdge = typeof SessionEdge.Type
