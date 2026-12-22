import { Predicate, type Schema, SchemaAST } from "effect"
import { OpenApi } from "effect/http-api"

import { VibestApi } from "./api.ts"

export * as Output from "./output.ts"

export const COMPONENTS = "#/components/schemas/"

const OWN_ERRORS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.values(VibestApi.groups).flatMap((group) =>
    Object.values(group.endpoints).map((endpoint) => [
      endpoint.identifier,
      new Set([...endpoint.error].flatMap((error) => SchemaAST.resolveIdentifier(error.ast) ?? [])),
    ]),
  ),
)

type Json = Schema.Json

export interface Stated {
  readonly operationId: string
  readonly schema: Json | undefined
  readonly stream: boolean
  readonly paged: boolean
  readonly errors: ReadonlyArray<string>
}

const isObject = (value: Json | undefined): value is Schema.JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value)

const member = (value: Json | undefined, key: string): Json | undefined => (isObject(value) ? value[key] : undefined)

const resolved = (schema: Json | undefined, root: Schema.JsonObject): Json | undefined => {
  const ref = member(schema, "$ref")

  return Predicate.isString(ref) && ref.startsWith(COMPONENTS)
    ? member(member(member(root, "components"), "schemas"), ref.slice(COMPONENTS.length))
    : schema
}

const isPage = (schema: Json | undefined, root: Schema.JsonObject): boolean => {
  const properties = member(resolved(schema, root), "properties")

  return member(properties, "data") !== undefined && member(properties, "cursor") !== undefined
}

const errorTags = (responses: Json | undefined): ReadonlyArray<string> =>
  isObject(responses)
    ? Object.entries(responses).flatMap(([status, response]) => {
        const description = member(response, "description")

        return Number(status) >= 400 && Predicate.isString(description) ? description.split(" | ") : []
      })
    : []

export const stated = (root: Json, operation: Json): Stated => {
  const components = isObject(root) ? root : {}
  const operationId = String(member(operation, "operationId"))
  const responses = member(operation, "responses")
  const content = member(member(responses, "200"), "content")
  const json = member(member(content, "application/json"), "schema")
  const events = member(member(member(member(content, "text/event-stream"), "schema"), "properties"), "data")
  const stream = events !== undefined
  const answer = json ?? (stream ? member(events, "contentSchema") : undefined)

  return {
    operationId,
    schema: answer,
    stream,
    paged: json !== undefined && isPage(json, components),
    errors: [...new Set(errorTags(responses))].filter((tag) => OWN_ERRORS.get(operationId)?.has(tag) ?? true),
  }
}

export const document = (): Json => JSON.parse(JSON.stringify(OpenApi.fromApi(VibestApi)))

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
