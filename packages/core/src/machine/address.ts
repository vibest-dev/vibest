import { AllDurableDefinitions } from "@vibest/schema/durable-event-manifest"
import { Event } from "@vibest/schema/event"
import { EventStream } from "@vibest/schema/event-stream"
import { address, SESSION_BOUND_BY, SESSION_REFERENCE, SessionPrefix } from "@vibest/schema/id"
import { Effect, Option, Predicate, Schema, SchemaAST } from "effect"

import type { SessionStore } from "../session/store.ts"

export * as Address from "./address.ts"

type Parents = Pick<SessionStore.Interface, "sessionParents">

type Edit = (id: string) => string

type Json = Schema.Json

type Projector = (value: Json, edit: Edit, parent?: Schema.JsonObject) => Json

const durableByType = new Map<string, { readonly data: Schema.Top; readonly aggregate: string }>(
  AllDurableDefinitions.map((definition) => [
    definition.type,
    { data: definition.data, aggregate: definition.durable.aggregate },
  ]),
)

const projectors = new WeakMap<object, Projector>()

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

const identifierOf = (ast: SchemaAST.AST) => SchemaAST.resolveAt<string>("identifier")(typeOf(ast))

const literalOf = (ast: SchemaAST.AST) => {
  const node = nodeOf(ast)

  return SchemaAST.isLiteral(node) ? node.literal : undefined
}

const isNullMember = (ast: SchemaAST.AST) => {
  const node = nodeOf(ast)

  return SchemaAST.isNull(node) || literalOf(node) === null
}

const isJsonObject = (value: Json | undefined): value is Schema.JsonObject =>
  value !== undefined && Predicate.isObject(value) && !Array.isArray(value)

const textOf = (value: Json | undefined) => (Predicate.isString(value) ? value : undefined)

const keep: Projector = (value) => value

const slot =
  (boundBy: ReadonlyArray<string>): Projector =>
  (value, edit, parent) => {
    if (!Predicate.isString(value)) return value

    if (
      parent !== undefined &&
      boundBy.some((field) => {
        const text = textOf(parent[field])

        return text !== undefined && text !== ""
      })
    )
      return value

    return edit(value)
  }

const nullOr =
  (inner: Projector): Projector =>
  (value, edit, parent) =>
    value === null ? value : inner(value, edit, parent)

const arrayOf =
  (element: Projector): Projector =>
  (value, edit, parent) => {
    if (!Array.isArray(value)) return value
    let changed = false

    const out = value.map((item) => {
      const next = element(item, edit, parent)

      if (next !== item) changed = true

      return next
    })

    return changed ? out : value
  }

const structOf =
  (
    fields: ReadonlyMap<string, Projector>,
    index: { readonly keyIsSlot: boolean; readonly value: Projector } | undefined,
  ): Projector =>
  (value, edit) => {
    if (!isJsonObject(value)) return value
    const entries: Array<readonly [string, Json]> = []
    let changed = false

    for (const [key, child] of Object.entries(value)) {
      const field = fields.get(key)
      let nextKey = key
      let nextChild = child

      if (field !== undefined) nextChild = field(child, edit, value)
      else if (index !== undefined) {
        if (index.keyIsSlot) nextKey = edit(key)
        nextChild = index.value(child, edit, value)
      }

      if (nextKey !== key || nextChild !== child) changed = true
      entries.push([nextKey, nextChild])
    }

    if (!changed) return value
    const listed = Object.fromEntries(entries)

    return isJsonObject(listed) ? listed : value
  }

const taggedOf =
  (tag: string, cases: ReadonlyMap<string, Projector>): Projector =>
  (value, edit, parent) => {
    if (!isJsonObject(value)) return value
    const label = textOf(value[tag])
    const chosen = label === undefined ? undefined : cases.get(label)

    return chosen === undefined ? value : chosen(value, edit, parent)
  }

const mirror = (before: Schema.JsonObject, after: Schema.JsonObject, aggregate: string): Schema.JsonObject => {
  if (!isJsonObject(before.data) || !isJsonObject(after.data)) return after
  const previous = textOf(before.data[aggregate])
  const updated = textOf(after.data[aggregate])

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

const withAggregate = (before: Schema.JsonObject, after: Json): Json => {
  if (!isJsonObject(after)) return after
  const type = textOf(before.type)
  const fact = type === undefined ? undefined : durableByType.get(type)

  return fact === undefined ? after : mirror(before, after, fact.aggregate)
}

const projectStored: Projector = (value, edit) => {
  if (!isJsonObject(value)) return value
  const type = textOf(value.type)
  const fact = type === undefined ? undefined : durableByType.get(type)

  if (fact === undefined || !isJsonObject(value.data)) return value
  const data = compile(fact.data.ast)(value.data, edit, value)

  if (data === value.data) return value

  return withAggregate(value, { ...value, data })
}

const projectStream: Projector = (value, edit) => {
  if (!isJsonObject(value)) return value

  return withAggregate(value, compile(EventStream.Item.ast)(value, edit))
}

const compile = (ast: SchemaAST.AST): Projector => {
  const node = nodeOf(ast)

  if (annotation(node, SESSION_REFERENCE) === true) {
    const boundBy = annotation(node, SESSION_BOUND_BY)
    const fields = Predicate.isString(boundBy) ? [boundBy] : []

    return slot(fields)
  }

  if (SchemaAST.isUnknown(node) || SchemaAST.isAny(node)) return keep

  if (SchemaAST.isUnion(node)) return compileUnion(node)

  if (SchemaAST.isArrays(node)) {
    const element = node.rest[0] ?? node.elements[0]

    return element === undefined ? keep : arrayOf(compile(element))
  }

  if (SchemaAST.isObjects(node)) return compileStruct(node)

  return keep
}

const compileUnion = (ast: SchemaAST.Union): Projector => {
  const present = ast.types.filter((type) => !isNullMember(type))

  if (present.length === 1 && present[0] !== undefined && present.length < ast.types.length)
    return nullOr(compile(present[0]))

  const cases = new Map<string, Projector>()
  let tag: string | undefined

  for (const type of ast.types) {
    const node = nodeOf(type)

    if (!SchemaAST.isObjects(node)) return keep

    const discriminants = node.propertySignatures.flatMap((prop) => {
      const literal = literalOf(prop.type)

      return Predicate.isString(literal) ? [{ field: String(prop.name), literal }] : []
    })

    if (discriminants.length === 0) return keep
    const chosen = discriminants.find((entry) => entry.field === "type" || entry.field === "_tag") ?? discriminants[0]!

    if (tag !== undefined && tag !== chosen.field) return keep
    tag = chosen.field
    cases.set(chosen.literal, compileStruct(node))
  }

  return tag === undefined || cases.size === 0 ? keep : taggedOf(tag, cases)
}

const compileStruct = (ast: SchemaAST.Objects): Projector => {
  if (identifierOf(ast) === "StoredEvent") return projectStored

  const edge = identifierOf(ast) === "SessionEdgeEnd"
  const fields = new Map<string, Projector>()

  for (const prop of ast.propertySignatures) {
    const name = String(prop.name)
    const field = compile(prop.type)

    if (edge && name === "sessionId" && annotation(prop.type, SESSION_REFERENCE) === true) {
      const boundBy = annotation(prop.type, SESSION_BOUND_BY)
      const fieldsBound = Predicate.isString(boundBy) ? [boundBy, "machineId"] : ["machineId"]

      fields.set(name, slot(fieldsBound))
    } else fields.set(name, field)
  }

  const index = ast.indexSignatures[0]

  if (index === undefined) return structOf(fields, undefined)

  return structOf(fields, {
    keyIsSlot: annotation(index.parameter, SESSION_REFERENCE) === true,
    value: compile(index.type),
  })
}

const projectorOf = (schema: { readonly ast: SchemaAST.AST }): Projector => {
  if (schema === EventStream.Item) return projectStream

  if (schema === Event.Stored) return projectStored

  const cached = projectors.get(schema.ast)

  if (cached !== undefined) return cached
  const projector = compile(schema.ast)

  projectors.set(schema.ast, projector)

  return projector
}

const rewritten = (sessionStore: Parents, machine: string, schema: { readonly ast: SchemaAST.AST }, value: Json) =>
  Effect.gen(function* () {
    const project = projectorOf(schema)
    const ids: Array<string> = []
    const seen = new Set<string>()

    const collect = (id: string) => {
      if (SessionPrefix.test(id) && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }

      return id
    }

    project(value, collect)
    const own = ids.length === 0 ? new Set<string>() : new Set((yield* sessionStore.sessionParents(ids)).keys())
    const qualify = (id: string) => (SessionPrefix.test(id) && !own.has(id) ? address(machine, id) : id)

    return project(value, qualify)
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
