import type { AnyNode, Expression, Pattern, PrivateIdentifier, SpreadElement } from "acorn"
import { Predicate } from "effect"
import { parseProgram } from "psychoscript/effect"

import type { DeclarationTool } from "./declarations.ts"

interface ToolReference {
  readonly server: string
  readonly tool: string
  readonly line: number
}

interface Call {
  readonly argument: Expression | SpreadElement | undefined
}

interface Keys {
  readonly named: ReadonlyArray<string>
  readonly spread: boolean
}

const TOOLS_GLOBAL = "tools"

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

  if (root.type !== "Identifier" || root.name !== TOOLS_GLOBAL) return undefined

  return { server: inner[1], tool: outer[1], line: node.loc?.start.line ?? 0 }
}

const patternNames = (pattern: Pattern | null): ReadonlyArray<string> => {
  if (pattern === null) return []

  switch (pattern.type) {
    case "Identifier":
      return [pattern.name]
    case "ObjectPattern":
      return pattern.properties.flatMap((property) =>
        patternNames(property.type === "Property" ? property.value : property.argument),
      )
    case "ArrayPattern":
      return pattern.elements.flatMap(patternNames)
    case "AssignmentPattern":
      return patternNames(pattern.left)
    case "RestElement":
      return patternNames(pattern.argument)
    case "MemberExpression":
      return []
  }
}

const boundNames = (node: AnyNode): ReadonlyArray<string> => {
  switch (node.type) {
    case "VariableDeclarator":
      return patternNames(node.id)
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return [
        ...(node.type !== "ArrowFunctionExpression" && node.id ? [node.id.name] : []),
        ...node.params.flatMap(patternNames),
      ]
    case "CatchClause":
      return patternNames(node.param ?? null)
    case "ClassDeclaration":
    case "ClassExpression":
      return node.id ? [node.id.name] : []
    default:
      return []
  }
}

const bindsName = (node: AnyNode, name: string): boolean =>
  boundNames(node).includes(name) || childrenOf(node).some((child) => bindsName(child, name))

const calleeOf = (node: AnyNode): AnyNode | undefined => {
  if (node.type !== "CallExpression") return undefined

  return node.callee.type === "ChainExpression" ? node.callee.expression : node.callee
}

const keysOf = (call: Call): Keys | undefined => {
  const { argument } = call

  if (argument === undefined) return { named: [], spread: false }

  if (argument.type !== "ObjectExpression") return undefined
  const named: Array<string> = []
  let spread = false

  for (const property of argument.properties) {
    if (property.type === "SpreadElement") {
      spread = true
      continue
    }

    const name = keyName(property.key, property.computed)

    if (name === undefined) return undefined
    named.push(name)
  }

  return { named, spread }
}

const argumentProblems = (path: string, tool: DeclarationTool, call: Call): ReadonlyArray<string> => {
  const keys = keysOf(call)
  const schema = tool.inputSchema

  if (keys === undefined || schema === undefined || !Predicate.isObject(schema.properties)) return []
  const accepted = Object.keys(schema.properties)
  const required = Array.isArray(schema.required) ? schema.required.filter(Predicate.isString) : []
  const takes = accepted.length === 0 ? "it takes none" : `it takes ${accepted.join(", ")}`
  const missing = keys.spread ? [] : required.filter((key) => !keys.named.includes(key))

  return [
    ...keys.named.filter((key) => !accepted.includes(key)).map((key) => `${path} has no argument "${key}"; ${takes}`),
    ...missing.map((key) => `${path} needs the argument "${key}"`),
  ]
}

export const checkToolCalls = (
  code: string,
  tools: ReadonlyArray<DeclarationTool>,
  servers: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const parsed = parseProgram(code)

  if (!parsed.ok) return [parsed.error.message]

  if (bindsName(parsed.program, TOOLS_GLOBAL)) return []
  const checked = new Set(servers)
  const declared = new Map(tools.map((tool) => [`${tool.server}.${tool.name}`, tool]))
  const problems: Array<string> = []

  const checkReference = (reference: ToolReference, call: Call | undefined): ReadonlyArray<string> => {
    const path = `tools.${reference.server}.${reference.tool}`
    const tool = declared.get(`${reference.server}.${reference.tool}`)

    if (tool !== undefined) return call === undefined ? [] : argumentProblems(path, tool, call)
    const names = tools.flatMap((each) => (each.server === reference.server ? [each.name] : [])).toSorted()
    const has = names.length === 0 ? "it has no tools" : `it has ${names.join(", ")}`

    return [`${path} does not exist; ${has}`]
  }

  const visit = (node: AnyNode, call: Call | undefined): void => {
    const reference = toolReference(node)

    if (reference !== undefined && checked.has(reference.server)) {
      problems.push(...checkReference(reference, call).map((problem) => `line ${reference.line}: ${problem}`))
    }

    const callee = calleeOf(node)

    for (const child of childrenOf(node)) {
      visit(child, child === callee && node.type === "CallExpression" ? { argument: node.arguments[0] } : undefined)
    }
  }

  visit(parsed.program, undefined)

  return problems
}
