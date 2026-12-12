import { AllDurableDefinitions } from "@vibest/schema/durable-event-manifest"
import { address, isSessionReference, SESSION_REFERENCE } from "@vibest/schema/id"
import { Effect, Option, Predicate, Schema, SchemaAST } from "effect"

export * as Address from "./address.ts"

const BARE = /^ses_[0-9A-Za-z]{1,26}$/

const durableData = new Map<string, { readonly ast: SchemaAST.AST }>(
  AllDurableDefinitions.map((definition) => [definition.type, definition.data]),
)

type Edit = (id: string) => string

type Json = Schema.Json

const typeOf = (ast: SchemaAST.AST, expanding = new Set<SchemaAST.AST>()): SchemaAST.AST => {
  if (expanding.has(ast)) return ast
  const type = SchemaAST.toType(ast)

  if (!SchemaAST.isSuspend(type) || expanding.has(type)) return type
  expanding.add(type)

  return typeOf(type.thunk(), expanding)
}

const isSlot = (ast: SchemaAST.AST) => SchemaAST.resolveAt<boolean>(SESSION_REFERENCE)(typeOf(ast)) === true

const isJsonObject = (value: Json): value is Schema.JsonObject => Predicate.isObject(value) && !Array.isArray(value)

const textOf = (value: Json | undefined) => (Predicate.isString(value) ? value : undefined)

const dataOf = (value: Json | undefined) =>
  value !== undefined && isJsonObject(value) ? textOf(value.sessionId) : undefined

const literal = (ast: SchemaAST.AST) => (SchemaAST.isLiteral(ast) ? ast.literal : undefined)

const declared = (ast: SchemaAST.AST) => (SchemaAST.isDeclaration(ast) ? ast.typeParameters[0] : undefined)

const score = (ast: SchemaAST.AST, value: Json, seen: Set<SchemaAST.AST>): number | undefined => {
  const node = typeOf(ast)

  if (seen.has(node)) return undefined

  if (SchemaAST.isUnion(node)) {
    seen.add(node)
    const chosen = choose(node, value, seen)

    return chosen === undefined ? undefined : score(chosen, value, seen)
  }

  const inner = declared(node)

  if (inner !== undefined) return score(inner, value, seen)

  if (SchemaAST.isUnknown(node) || SchemaAST.isAny(node)) return 0

  if (SchemaAST.isString(node)) return Predicate.isString(value) ? 0 : undefined

  if (SchemaAST.isNumber(node)) return Predicate.isNumber(value) ? 0 : undefined

  if (SchemaAST.isBoolean(node)) return Predicate.isBoolean(value) ? 0 : undefined

  if (SchemaAST.isNull(node) || literal(node) === null) return value === null ? 1 : undefined

  const exact = literal(node)

  if (exact !== undefined) return value === exact ? 2 : undefined

  if (SchemaAST.isArrays(node)) return Array.isArray(value) ? 0 : undefined

  if (SchemaAST.isObjects(node)) {
    if (!isJsonObject(value)) return undefined
    let matched = 0

    for (const prop of node.propertySignatures) {
      const propLiteral = literal(typeOf(prop.type))

      if (propLiteral === undefined) continue

      if (value[String(prop.name)] !== propLiteral) return undefined
      matched += 2
    }

    return matched
  }

  return undefined
}

const choose = (ast: SchemaAST.Union, value: Json, seen: Set<SchemaAST.AST>): SchemaAST.AST | undefined => {
  let best: { readonly ast: SchemaAST.AST; readonly score: number } | undefined

  for (const type of ast.types) {
    const ranked = score(type, value, seen)

    if (ranked === undefined) continue

    if (best === undefined || ranked > best.score) best = { ast: typeOf(type), score: ranked }
  }

  return best?.ast
}

const elementAt = (ast: SchemaAST.Arrays, index: number) =>
  index < ast.elements.length ? ast.elements[index] : ast.rest[0]

const walkArray = (ast: SchemaAST.Arrays, value: Json, edit: Edit, machine: string): Json => {
  if (!Array.isArray(value)) return value
  let changed = false

  const out = value.map((item, index) => {
    const element = elementAt(ast, index)

    if (element === undefined) return item
    const next = walk(element, item, edit, machine)

    if (next !== item) changed = true

    return next
  })

  return changed ? out : value
}

const walkObject = (ast: SchemaAST.Objects, value: Json, edit: Edit, machine: string): Json => {
  if (!isJsonObject(value)) return value
  const props = new Map(ast.propertySignatures.map((prop) => [String(prop.name), prop.type]))
  const index = ast.indexSignatures.find((sig) => isSessionReference(sig.parameter)) ?? ast.indexSignatures[0]
  const entries: Array<readonly [string, Json]> = []
  let changed = false

  for (const [key, child] of Object.entries(value)) {
    const prop = props.get(key)
    let nextKey = key
    let nextChild = child

    const slot = ownedElsewhere(key, value, machine) ? unchanged : edit

    if (prop !== undefined) nextChild = walkChild(prop, key, child, value, slot, machine)
    else if (index !== undefined) {
      if (isSessionReference(index.parameter)) nextKey = slot(key)
      nextChild = walk(index.type, child, slot, machine)
    }

    if (nextKey !== key || nextChild !== child) changed = true
    entries.push([nextKey, nextChild])
  }

  if (!changed) return value
  const listed = Object.fromEntries(entries)

  if (!isJsonObject(listed)) return value
  const data = listed.data
  const durable = value.durable
  const nextDurable = listed.durable
  const previous = dataOf(value.data)
  const updated = dataOf(data)

  if (
    previous === undefined ||
    updated === undefined ||
    previous === updated ||
    durable === undefined ||
    !isJsonObject(durable) ||
    durable.aggregateId !== previous ||
    nextDurable === undefined ||
    !isJsonObject(nextDurable)
  )
    return listed

  return { ...listed, durable: { ...nextDurable, aggregateId: updated } }
}

const walkChild = (
  ast: SchemaAST.AST,
  key: string,
  value: Json,
  parent: Schema.JsonObject,
  edit: Edit,
  machine: string,
): Json => {
  const node = typeOf(ast)

  if ((SchemaAST.isUnknown(node) || SchemaAST.isAny(node)) && key === "data" && Predicate.isString(parent.type)) {
    const found = durableData.get(parent.type)

    if (found !== undefined) return walk(found.ast, value, edit, machine)
  }

  return walk(ast, value, edit, machine)
}

const walk = (ast: SchemaAST.AST, value: Json, edit: Edit, machine: string): Json => {
  const node = typeOf(ast)

  if (isSlot(node)) return Predicate.isString(value) ? edit(value) : value
  const inner = declared(node)

  if (inner !== undefined) return walk(inner, value, edit, machine)

  if (SchemaAST.isUnknown(node) || SchemaAST.isAny(node)) return value

  if (SchemaAST.isUnion(node)) {
    const chosen = choose(node, value, new Set())

    return chosen === undefined ? value : walk(chosen, value, edit, machine)
  }

  if (SchemaAST.isArrays(node)) return walkArray(node, value, edit, machine)

  if (SchemaAST.isObjects(node)) return walkObject(node, value, edit, machine)

  return value
}

const unchanged = (id: string) => id

const ownedElsewhere = (key: string, value: Schema.JsonObject, machine: string) => {
  if (key === "toSessionId") return textOf(value.toMachineId) !== undefined

  if (key !== "sessionId") return false
  const named = textOf(value.machine)

  if (named !== undefined && named !== machine) return true

  return textOf(value.machineId) !== undefined && value.projectId !== undefined
}

const rewritten = (machine: string, schema: { readonly ast: SchemaAST.AST }, value: Json) => {
  const qualify = (id: string) => (BARE.test(id) ? address(machine, id) : id)

  return walk(schema.ast, value, qualify, machine)
}

export const localized = <A>(machine: string, schema: { readonly ast: SchemaAST.AST }, value: A) =>
  Effect.sync(() => {
    const encoded = JSON.stringify(value)
    const json = Option.getOrUndefined(Schema.decodeUnknownOption(Schema.Json)(JSON.parse(encoded)))

    if (json === undefined) return value
    const next = rewritten(machine, schema, json)

    if (next === json) return value
    const restored: A = JSON.parse(JSON.stringify(next))

    return restored
  })
