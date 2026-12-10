import fs from "node:fs"

import { normalized } from "../shared.mjs"

export const RULES = ".agents/rules/http-api-and-naming.md"

export const BASELINE = new URL("./baseline.txt", import.meta.url)

export const baseline = new Set(
  fs
    .readFileSync(BASELINE, "utf8")
    .split("\n")
    .filter((line) => line !== ""),
)

export const repoPath = (context) =>
  /(?:^|\/)((?:packages|apps)\/.+)$/.exec(normalized(context))?.[1] ?? normalized(context)

export const SCHEMA_SOURCE = /^@(?:vibest|opencode)\/schema(?:\/|$)/

export const schemaImports = (program, source = SCHEMA_SOURCE) =>
  new Set(
    program.body.flatMap((statement) =>
      statement.type === "ImportDeclaration" && source.test(statement.source.value)
        ? statement.specifiers.map((specifier) => specifier.local.name)
        : [],
    ),
  )

export const rootName = (node) => {
  if (node.type === "Identifier") return node.name

  if (node.type === "MemberExpression") return rootName(node.object)

  if (node.type === "TSQualifiedName") return rootName(node.left)

  return undefined
}

const isHandle = (node) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "HttpApiEndpoint" &&
  node.arguments[0]?.type === "Literal"

const isHandler = (node) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.property.type === "Identifier" &&
  node.callee.property.name === "handle" &&
  node.arguments[0]?.type === "Literal"

export const ownerName = (node) => {
  for (let at = node.parent; at !== undefined && at !== null; at = at.parent) {
    if (isHandle(at) || isHandler(at)) return at.arguments[0].value

    if (at.type === "VariableDeclarator" && at.id.type === "Identifier") return at.id.name

    if ((at.type === "FunctionDeclaration" || at.type === "ClassDeclaration") && at.id !== null) return at.id.name

    if (at.type === "MethodDefinition" && at.key.type === "Identifier") return at.key.name
  }

  return "<module>"
}

export const report = (context, rule, node, message) => {
  const key = `${rule} ${repoPath(context)} ${ownerName(node)}`

  if (!baseline.has(key)) context.report({ node, message: `${message} [${key}]` })
}
