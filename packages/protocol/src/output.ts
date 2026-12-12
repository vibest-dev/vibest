import { CLI_OUTPUTS } from "@vibest/schema/cli-output"
import { Spilled } from "@vibest/schema/spill"
import { SchemaType } from "@vibest/util/schema-type"
import { Predicate, Schema } from "effect"
import { OpenApi } from "effect/http-api"

import { VibestApi } from "./api.ts"

export * as Output from "./output.ts"

const COMPONENTS = "#/components/schemas/"

type Json = Schema.Json

export interface Stated {
  readonly operationId: string
  readonly stream: boolean
  readonly type: string | undefined
  readonly errors: ReadonlyArray<string>
}

const isObject = (value: Json | undefined): value is Schema.JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value)

const member = (value: Json | undefined, key: string): Json | undefined => (isObject(value) ? value[key] : undefined)

const declared = (schema: Json | undefined, root: Schema.JsonObject, prefix = COMPONENTS): string => {
  const { type, declarations } = SchemaType.declare(schema, root, prefix)

  return [type, ...declarations].join("\n\n")
}

const errorTags = (responses: Json | undefined): ReadonlyArray<string> =>
  isObject(responses)
    ? Object.entries(responses).flatMap(([status, response]) => {
        const description = member(response, "description")

        return Number(status) >= 400 && Predicate.isString(description) ? description.split(" | ") : []
      })
    : []

export const typeOf = (schema: Schema.Top): string => {
  const document = Schema.toJsonSchemaDocument(schema)
  const root: Schema.JsonObject = JSON.parse(JSON.stringify({ ...document.schema, $defs: document.definitions }))

  return declared(root, root, "#/$defs/")
}

export const spilledType = (): string => typeOf(Spilled)

export const cliOutputs = (): ReadonlyArray<readonly [string, string]> =>
  Object.entries(CLI_OUTPUTS).map(([name, schema]) => [name, typeOf(schema)])

export const stated = (root: Json, operation: Json): Stated => {
  const components = isObject(root) ? root : {}
  const responses = member(operation, "responses")
  const content = member(member(responses, "200"), "content")
  const json = member(member(content, "application/json"), "schema")
  const events = member(member(member(member(content, "text/event-stream"), "schema"), "properties"), "data")
  const stream = events !== undefined

  return {
    operationId: String(member(operation, "operationId")),
    stream,
    type:
      json !== undefined
        ? declared(json, components)
        : stream
          ? declared(member(events, "contentSchema"), components)
          : undefined,
    errors: [...new Set(errorTags(responses))],
  }
}

export const ofApi = (): ReadonlyMap<string, Stated> => all(JSON.parse(JSON.stringify(OpenApi.fromApi(VibestApi))))

export const all = (root: Json): ReadonlyMap<string, Stated> => {
  const found = new Map<string, Stated>()

  const paths = member(root, "paths")

  for (const methods of isObject(paths) ? Object.values(paths) : [])
    for (const operation of isObject(methods) ? Object.values(methods) : []) {
      const one = stated(root, operation)
      found.set(one.operationId, one)
    }

  return found
}
