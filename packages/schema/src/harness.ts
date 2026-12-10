import { Schema } from "effect"

export * as Harness from "./harness.ts"

export const InstallInput = Schema.Struct({ reviewed: Schema.NullOr(Schema.String) }).annotate({
  identifier: "HarnessInstallInput",
})
