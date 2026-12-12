import { Schema } from "effect"

export * as Harness from "./harness.ts"

export const Id = Schema.String.pipe(Schema.brand("Harness.Id"))

export type Id = typeof Id.Type

export const InstallInput = Schema.Struct({ reviewed: Schema.NullOr(Schema.String) }).annotate({
  identifier: "HarnessInstallInput",
})
