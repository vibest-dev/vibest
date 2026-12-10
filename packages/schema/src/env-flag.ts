import { Config, Effect, Schema } from "effect"

export const envFlag = (name: string, fallback: boolean) =>
  Config.schema(Schema.Literals(["0", "1"]), name).pipe(
    Config.map((value) => value === "1"),
    Config.withDefault(fallback),
    Effect.orElseSucceed(() => fallback),
  )
