import { messageOf } from "@vibest/schema/error"
import { Workflow } from "@vibest/schema/workflow"
import { Effect, JsonSchema, Result, Schema, SchemaIssue, SchemaRepresentation } from "effect"

const issuesOf = SchemaIssue.makeFormatterStandardSchemaV1()

export const compile = (schema: JsonSchema.JsonSchema) =>
  Schema.make<Schema.Codec<unknown>>(
    SchemaRepresentation.fromJsonSchemaDocument(JsonSchema.fromSchemaDraft2020_12(schema), { patterns: "ignore" }).ast,
  )

const invalid = (message: string) => new Workflow.InvalidWorkflowOutput({ message })

export const encode = Effect.fnUntraced(function* (outputSchema: string | null, output: string) {
  if (outputSchema === null) return JSON.stringify(output)

  const value: unknown = yield* Effect.try({
    try: () => JSON.parse(output),
    catch: (cause) => invalid(`The output is not JSON: ${messageOf(cause)}`),
  })

  const checked = Schema.decodeUnknownResult(compile(JSON.parse(outputSchema)))(value, { errors: "all" })

  if (Result.isSuccess(checked)) return JSON.stringify(value)

  const problems = issuesOf(checked.failure.issue).issues.map(({ path, message }) =>
    path === undefined || path.length === 0 ? `- ${message}` : `- ${path.join(".")}: ${message}`,
  )

  return yield* invalid(`The output does not fit:\n${problems.join("\n")}`)
})
