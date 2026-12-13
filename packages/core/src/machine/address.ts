import { AllDurableDefinitions } from "@vibest/schema/durable-event-manifest"
import { address, SESSION_BOUND_BY, SESSION_REFERENCE, SessionPrefix } from "@vibest/schema/id"
import { Effect, Option, Predicate, Schema, SchemaAST } from "effect"

import type { SessionStore } from "../session/store.ts"

export * as Address from "./address.ts"

const durableFacts = new Map<string, { readonly ast: SchemaAST.AST; readonly aggregate: string }>(
  AllDurableDefinitions.map((definition) => [
    definition.type,
    { ast: definition.data.ast, aggregate: definition.durable.aggregate },
  ]),
)

type Parents = Pick<SessionStore.Interface, "sessionParents">

type Edit = (id: string) => string

type Json = Schema.Json

const typeOf = (ast: SchemaAST.AST, expanding = new Set<SchemaAST.AST>()): SchemaAST.AST => {
  if (expanding.has(ast)) return ast
  const type = SchemaAST.toType(ast)

  if (!SchemaAST.isSuspend(type) || expanding.has(type)) return type
  expanding.add(type)

  return typeOf(type.thunk(), expanding)
}

const declared = (ast: SchemaAST.AST) => (SchemaAST.isDeclaration(ast) ? ast.typeParameters[0] : undefined)

const nodeOf = (ast: SchemaAST.AST): SchemaAST.AST => {
  const node = typeOf(ast)
  const inner = declared(node)

  return inner === undefined ? node : nodeOf(inner)
}

const isJsonObject = (value: Json | undefined): value is Schema.JsonObject =>
  value !== undefined && Predicate.isObject(value) && !Array.isArray(value)

const textOf = (value: Json | undefined) => (Predicate.isString(value) ? value : undefined)

const literal = (ast: SchemaAST.AST) => {
  const node = nodeOf(ast)

  return SchemaAST.isLiteral(node) ? node.literal : undefined
}

const opaque = (ast: SchemaAST.AST) => {
  const node = nodeOf(ast)

  return SchemaAST.isUnknown(node) || SchemaAST.isAny(node)
}

const annotation = (ast: SchemaAST.AST, key: string): string | boolean | undefined => {
  const node = typeOf(ast)
  const direct = SchemaAST.resolveAt<string | boolean>(key)(node)

  if (direct !== undefined) return direct

  if (SchemaAST.isUnion(node)) {
    for (const type of node.types) {
      const found = annotation(type, key)

      if (found !== undefined) return found
    }
  }

  const inner = declared(node)

  return inner === undefined ? undefined : annotation(inner, key)
}

const isSlot = (ast: SchemaAST.AST) => annotation(ast, SESSION_REFERENCE) === true

const accepts = (ast: SchemaAST.AST, value: Json): boolean => {
  const node = nodeOf(ast)

  if (SchemaAST.isUnion(node)) return select(node, value) !== undefined

  if (opaque(node)) return true

  if (SchemaAST.isString(node)) return Predicate.isString(value)

  if (SchemaAST.isNumber(node)) return Predicate.isNumber(value)

  if (SchemaAST.isBoolean(node)) return Predicate.isBoolean(value)

  if (SchemaAST.isNull(node) || literal(node) === null) return value === null

  const exact = literal(node)

  if (exact !== undefined) return value === exact

  if (SchemaAST.isArrays(node)) return Array.isArray(value)

  if (!SchemaAST.isObjects(node) || !isJsonObject(value)) return false

  for (const prop of node.propertySignatures) {
    const propLiteral = literal(prop.type)

    if (propLiteral !== undefined && value[String(prop.name)] !== propLiteral) return false
  }

  return true
}

const select = (ast: SchemaAST.Union, value: Json): SchemaAST.AST | undefined => {
  const concrete = ast.types.filter((type) => !opaque(type))
  const pool = concrete.length === 0 ? ast.types : concrete
  const matched = pool.filter((type) => accepts(nodeOf(type), value))

  const [only] = matched

  return matched.length === 1 && only !== undefined ? nodeOf(only) : undefined
}

const elementAt = (ast: SchemaAST.Arrays, index: number) =>
  index < ast.elements.length ? ast.elements[index] : ast.rest[0]

const paired = (ast: SchemaAST.AST, parent: Schema.JsonObject) => {
  const field = annotation(ast, SESSION_BOUND_BY)

  if (!Predicate.isString(field)) return false
  const text = textOf(parent[field])

  return text !== undefined && text !== ""
}

const walkArray = (ast: SchemaAST.Arrays, value: Json, edit: Edit): Json => {
  if (!Array.isArray(value)) return value
  let changed = false

  const out = value.map((item, index) => {
    const element = elementAt(ast, index)

    if (element === undefined) return item
    const next = walk(element, item, edit)

    if (next !== item) changed = true

    return next
  })

  return changed ? out : value
}

const walkObject = (ast: SchemaAST.Objects, value: Schema.JsonObject, edit: Edit): Json => {
  const props = new Map(ast.propertySignatures.map((prop) => [String(prop.name), prop.type]))
  const index = ast.indexSignatures[0]
  const entries: Array<readonly [string, Json]> = []
  let changed = false

  for (const [key, child] of Object.entries(value)) {
    const prop = props.get(key)
    let nextKey = key
    let nextChild = child

    if (prop !== undefined) {
      const fact = opaque(prop) ? durableFacts.get(textOf(value.type) ?? "") : undefined

      nextChild =
        fact !== undefined ? walk(fact.ast, child, edit) : walk(prop, child, paired(prop, value) ? keep : edit)
    } else if (index !== undefined && isSlot(index.parameter)) nextKey = edit(key)

    if (index !== undefined && prop === undefined) nextChild = walk(index.type, child, edit)

    if (nextKey !== key || nextChild !== child) changed = true
    entries.push([nextKey, nextChild])
  }

  if (!changed) return value
  const listed = Object.fromEntries(entries)

  if (!isJsonObject(listed)) return value

  return mirror(value, listed)
}

const mirror = (before: Schema.JsonObject, after: Schema.JsonObject) => {
  const type = textOf(before.type)
  const fact = type === undefined ? undefined : durableFacts.get(type)

  if (fact === undefined || !isJsonObject(before.data) || !isJsonObject(after.data)) return after
  const previous = textOf(before.data[fact.aggregate])
  const updated = textOf(after.data[fact.aggregate])

  if (
    previous === undefined ||
    updated === undefined ||
    previous === updated ||
    !isJsonObject(before.durable) ||
    before.durable.aggregateId !== previous ||
    !isJsonObject(after.durable)
  )
    return after

  return { ...after, durable: { ...after.durable, aggregateId: updated } }
}

const keep = (id: string) => id

const walk = (ast: SchemaAST.AST, value: Json, edit: Edit): Json => {
  const node = nodeOf(ast)

  if (isSlot(node)) return Predicate.isString(value) ? edit(value) : value

  if (opaque(node)) return value

  if (SchemaAST.isUnion(node)) {
    const chosen = select(node, value)

    return chosen === undefined ? value : walk(chosen, value, edit)
  }

  if (SchemaAST.isArrays(node)) return walkArray(node, value, edit)

  if (SchemaAST.isObjects(node) && isJsonObject(value)) return walkObject(node, value, edit)

  return value
}

const rewritten = (sessionStore: Parents, machine: string, schema: { readonly ast: SchemaAST.AST }, value: Json) =>
  Effect.gen(function* () {
    const ids: Array<string> = []
    const seen = new Set<string>()

    const collect = (id: string) => {
      if (SessionPrefix.test(id) && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }

      return id
    }

    walk(schema.ast, value, collect)
    const own = ids.length === 0 ? new Set<string>() : new Set((yield* sessionStore.sessionParents(ids)).keys())
    const qualify = (id: string) => (SessionPrefix.test(id) && !own.has(id) ? address(machine, id) : id)

    return walk(schema.ast, value, qualify)
  })

export const localized = <A>(
  sessionStore: Parents,
  machine: string,
  schema: { readonly ast: SchemaAST.AST },
  value: A,
) =>
  Effect.gen(function* () {
    const encoded = JSON.stringify(value)
    const json = Option.getOrUndefined(Schema.decodeUnknownOption(Schema.Json)(JSON.parse(encoded)))

    if (json === undefined) return value
    const next = yield* rewritten(sessionStore, machine, schema, json)

    if (next === json) return value
    const restored: A = JSON.parse(JSON.stringify(next))

    return restored
  })
