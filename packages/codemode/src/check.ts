import { SchemaType } from "@vibest/util/schema-type"
import type { AnyNode, Expression, PrivateIdentifier, SpreadElement } from "acorn"
import { Predicate } from "effect"
import { parseProgram } from "psychoscript/effect"

import type { DeclarationTool } from "./declarations.ts"

interface ToolReference {
  readonly server: string
  readonly tool: string
  readonly line: number
}

type Argument = Expression | SpreadElement | undefined

const isSyntaxNode: Predicate.Refinement<unknown, AnyNode> = (value): value is AnyNode =>
  Predicate.hasProperty(value, "type") && Predicate.isString(value.type)

const childrenOf = (node: AnyNode): ReadonlyArray<AnyNode> =>
  Object.values(node).flatMap((value) =>
    (Array.isArray(value) ? value : [value]).flatMap((item) => (isSyntaxNode(item) ? [item] : [])),
  )

const keyName = (key: Expression | PrivateIdentifier, computed: boolean): string | undefined => {
  if (!computed && key.type === "Identifier") return key.name

  return key.type === "Literal" && Predicate.isString(key.value) ? key.value : undefined
}

const memberName = (node: AnyNode): readonly [object: AnyNode, name: string] | undefined => {
  if (node.type !== "MemberExpression") return undefined
  const name = keyName(node.property, node.computed)

  return name === undefined ? undefined : [node.object, name]
}

const toolReference = (node: AnyNode): ToolReference | undefined => {
  const outer = memberName(node)
  const inner = outer === undefined ? undefined : memberName(outer[0])

  if (outer === undefined || inner === undefined) return undefined
  const root = inner[0]

  if (root.type !== "Identifier" || root.name !== "tools") return undefined

  return { server: inner[1], tool: outer[1], line: node.loc?.start.line ?? 0 }
}

const calleeOf = (node: AnyNode): AnyNode | undefined => {
  if (node.type !== "CallExpression") return undefined

  return node.callee.type === "ChainExpression" ? node.callee.expression : node.callee
}

const literalKeys = (argument: Argument): ReadonlyArray<string> | undefined => {
  if (argument?.type !== "ObjectExpression") return undefined
  const keys: Array<string> = []

  for (const property of argument.properties) {
    const name = property.type === "Property" ? keyName(property.key, property.computed) : undefined

    if (name === undefined) return undefined
    keys.push(name)
  }

  return keys
}

const argumentProblems = (path: string, tool: DeclarationTool, argument: Argument): ReadonlyArray<string> => {
  const keys = literalKeys(argument)
  const schema = tool.inputSchema

  if (keys === undefined || schema === undefined || !Predicate.isObject(schema.properties)) return []
  const accepted = Object.keys(schema.properties)
  const required = Array.isArray(schema.required) ? schema.required.filter(Predicate.isString) : []
  const takes = accepted.length === 0 ? "it takes none" : `it takes ${accepted.join(", ")}`

  return [
    ...keys.filter((key) => !accepted.includes(key)).map((key) => `${path} has no argument "${key}"; ${takes}`),
    ...required.filter((key) => !keys.includes(key)).map((key) => `${path} needs the argument "${key}"`),
  ]
}

export const checkToolCalls = (
  code: string,
  tools: ReadonlyArray<DeclarationTool>,
  servers: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const parsed = parseProgram(code)

  if (!parsed.ok) return [parsed.error.message]
  const checked = new Set(servers.map(SchemaType.toIdentifier))

  const declared = new Map(
    tools.map((tool) => [`${SchemaType.toIdentifier(tool.server)}.${SchemaType.toIdentifier(tool.name)}`, tool]),
  )

  const problems: Array<string> = []

  const offered = (server: string) =>
    tools
      .flatMap((tool) => (SchemaType.toIdentifier(tool.server) === server ? [SchemaType.toIdentifier(tool.name)] : []))
      .toSorted()

  const checkReference = (reference: ToolReference, argument: Argument): ReadonlyArray<string> => {
    const path = `tools.${SchemaType.toIdentifier(reference.server)}.${SchemaType.toIdentifier(reference.tool)}`
    const tool = declared.get(path.slice("tools.".length))

    if (tool !== undefined) return argumentProblems(path, tool, argument)
    const names = offered(SchemaType.toIdentifier(reference.server))
    const has = names.length === 0 ? "it has no tools" : `it has ${names.join(", ")}`

    return [`${path} does not exist; ${has}`]
  }

  const visit = (node: AnyNode, argument: Argument): void => {
    const reference = toolReference(node)

    if (reference !== undefined && checked.has(SchemaType.toIdentifier(reference.server))) {
      problems.push(...checkReference(reference, argument).map((problem) => `line ${reference.line}: ${problem}`))
    }

    const callee = calleeOf(node)

    for (const child of childrenOf(node)) {
      visit(child, child === callee && node.type === "CallExpression" ? node.arguments[0] : undefined)
    }
  }

  visit(parsed.program, undefined)

  return problems
}
