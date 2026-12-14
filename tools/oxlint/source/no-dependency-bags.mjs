import { normalized } from "../shared.mjs"

const pending = [
  "/packages/core/src/automation/execute.ts",
  "/packages/core/src/automation/notice.ts",
  "/packages/core/src/automation/watch.ts",
  "/packages/mcp/src/connection.ts",
  "/packages/mcp/src/entry.ts",
  "/packages/runtime-herdr/src/terminal-runtime.ts",
  "/packages/runtime-herdr-core/src/terminal-runtime.ts",
  "/packages/runtime-rex/src/terminal-runtime.ts",
]

const message =
  "No dependency bags: take services from the service graph when the layer is built, not as a record parameter."

const isService = (type) => {
  if (type?.type === "TSIndexedAccessType") return type.indexType?.literal?.value === "Service"

  if (type?.type !== "TSTypeReference" || type.typeName?.type !== "TSQualifiedName") return false
  const { left, right } = type.typeName

  return right.name === "Interface" || (left.name === "Scope" && right.name === "Scope")
}

const declared = (statement) => (statement.type === "ExportNamedDeclaration" ? statement.declaration : statement)

const literalMembers = (node) =>
  node?.type === "TSInterfaceDeclaration"
    ? node.body.body
    : node?.type === "TSTypeAliasDeclaration" && node.typeAnnotation.type === "TSTypeLiteral"
      ? node.typeAnnotation.members
      : undefined

export const noDependencyBags = {
  create(context) {
    const file = normalized(context)

    if (
      !/\/packages\/[^/]+\/src\//u.test(file) ||
      file.includes("/packages/testkit/src/") ||
      pending.some((part) => file.includes(part))
    )
      return {}
    const local = new Map()

    const membersOf = (type) =>
      type?.type === "TSTypeLiteral"
        ? type.members
        : type?.type === "TSTypeReference" && type.typeName.type === "Identifier"
          ? local.get(type.typeName.name)
          : undefined

    const check = (fn) => {
      for (const param of fn.params) {
        const target = param.type === "AssignmentPattern" ? param.left : param
        const members = membersOf(target.typeAnnotation?.typeAnnotation) ?? []

        if (members.some((member) => isService(member.typeAnnotation?.typeAnnotation)))
          context.report({ node: param, message })
      }
    }

    return {
      Program(program) {
        for (const statement of program.body) {
          const node = declared(statement)
          const members = literalMembers(node)

          if (members !== undefined) local.set(node.id.name, members)
        }
      },
      ArrowFunctionExpression: check,
      FunctionExpression: check,
      FunctionDeclaration: check,
    }
  },
}
