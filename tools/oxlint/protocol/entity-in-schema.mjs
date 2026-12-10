import { normalized } from "../shared.mjs"
import { report, RULES, rootName, schemaImports } from "./shared.mjs"

const SCOPE = /\/packages\/protocol\/src\//
const ENVELOPES = /\/packages\/protocol\/src\/(page|errors|middleware|protocol)\.ts$/
const BUILDERS = new Set(["Struct", "Union", "Class", "TaggedClass", "TaggedStruct", "Opaque"])
const EVENTS = new Set(["ephemeral", "durable"])
const REQUEST_KEYS = new Set(["payload", "query", "params", "headers", "error"])
const REQUEST_NAME = /(Body|Payload|Request)$/
const SUCCESS_KEYS = new Set(["success", "data"])
const EMPTY = new Set(["NoContent", "Void", "Empty"])

const memberCall = (node, object, names) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.property.type === "Identifier" &&
  names.has(node.callee.property.name) &&
  (object === undefined || (node.callee.object.type === "Identifier" && node.callee.object.name === object))

const builds = (node) =>
  memberCall(node, "Schema", BUILDERS) ||
  memberCall(node, "Event", EVENTS) ||
  memberCall(node, undefined, new Set(["mapFields"]))

const keyName = (property) =>
  property.type === "Property" && !property.computed
    ? property.key.type === "Identifier"
      ? property.key.name
      : property.key.value
    : undefined

const exempt = (node) => {
  for (let at = node.parent; at !== undefined && at !== null; at = at.parent) {
    if (builds(at)) return true

    if (at.type === "Property" && REQUEST_KEYS.has(keyName(at))) return true

    if (at.type === "VariableDeclarator" && at.id.type === "Identifier" && REQUEST_NAME.test(at.id.name)) return true
  }

  return false
}

const inEndpoint = (property) => {
  const call = property.parent?.parent

  return (
    call?.type === "CallExpression" &&
    call.callee.type === "MemberExpression" &&
    call.callee.object.type === "Identifier" &&
    (call.callee.object.name === "HttpApiEndpoint" ||
      (call.callee.object.name === "HttpApiSchema" && keyName(property) === "data"))
  )
}

export const entityInSchema = {
  create(context) {
    const file = normalized(context)

    if (!SCOPE.test(file) || ENVELOPES.test(file)) return {}
    const defined = `An entity or answer is defined once in packages/schema; packages/protocol holds only endpoints and envelopes (${RULES} section 1).`
    const answered = `An endpoint answers a schema exported by packages/schema, optionally in Page(...) or HttpApiSchema.StreamSse({ data }) (${RULES} section 1).`
    let imported = new Set()

    const fromSchema = (node) => {
      if (node.type === "Identifier" || node.type === "MemberExpression")
        return imported.has(rootName(node)) || EMPTY.has(node.type === "Identifier" ? node.name : node.property.name)

      if (node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === "Page")
        return node.arguments[1] !== undefined && fromSchema(node.arguments[1])

      return node.type === "CallExpression" && memberCall(node, "HttpApiSchema", new Set(["StreamSse"]))
    }

    return {
      Program(node) {
        imported = schemaImports(node)
      },
      CallExpression(node) {
        if (builds(node) && !exempt(node)) report(context, "entity-in-schema", node, defined)
      },
      Property(node) {
        if (!SUCCESS_KEYS.has(keyName(node)) || !inEndpoint(node) || builds(node.value)) return

        if (!fromSchema(node.value)) report(context, "entity-in-schema", node.value, answered)
      },
    }
  },
}
