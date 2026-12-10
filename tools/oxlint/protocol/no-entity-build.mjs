import { normalized } from "../shared.mjs"
import { report, RULES, rootName, schemaImports } from "./shared.mjs"

const SCOPE = /\/(packages\/(server|client|protocol)|apps\/[^/]+)\/src\//
const ACTOR = /\/packages\/server\/src\/handlers\/caller\.ts$/
const TEST = /\.test\.[cm]?[jt]sx?$/
const ENTITY_SOURCE = /^@(?:(?:vibest|opencode)\/schema(?:\/|$)|vibest\/protocol\/(?:schemas|payloads)$)/
const WRAPPERS = new Set(["TSSatisfiesExpression", "TSAsExpression"])

export const noEntityBuild = {
  create(context) {
    const file = normalized(context)

    if (!SCOPE.test(file) || ACTOR.test(file) || TEST.test(file)) return {}
    const message = `An entity is built only in packages/core; pass the value core returns unchanged (${RULES} section 1).`
    let imported = new Set()

    const isSchemaType = (annotation) => {
      const type = annotation?.type === "TSTypeAnnotation" ? annotation.typeAnnotation : annotation

      if (type === undefined || type === null) return false

      if (type.type === "TSUnionType") return type.types.some(isSchemaType)

      if (type.type === "TSTypeReference") return imported.has(rootName(type.typeName))

      return type.type === "TSTypeQuery" && imported.has(rootName(type.exprName))
    }

    const returnTypeOf = (node) => {
      for (let at = node.parent; at !== undefined && at !== null; at = at.parent)
        if (
          at.type === "ArrowFunctionExpression" ||
          at.type === "FunctionExpression" ||
          at.type === "FunctionDeclaration"
        )
          return at.returnType

      return undefined
    }

    const annotated = (node) => {
      const parent = node.parent

      if (WRAPPERS.has(parent.type)) return isSchemaType(parent.typeAnnotation)

      if (parent.type === "VariableDeclarator") return isSchemaType(parent.id.typeAnnotation)

      if (parent.type === "ArrowFunctionExpression" && parent.body === node) return isSchemaType(parent.returnType)

      return parent.type === "ReturnStatement" && isSchemaType(returnTypeOf(parent))
    }

    const declared = (statements, name) =>
      statements
        .flatMap((s) => (s.type === "VariableDeclaration" ? s.declarations : []))
        .find((d) => d.id.type === "Identifier" && d.id.name === name)?.id

    const declaration = (node, name) => {
      for (let at = node.parent; at !== undefined && at !== null; at = at.parent) {
        const param = at.params?.find((p) => p.type === "Identifier" && p.name === name)

        if (param !== undefined) return param
        const variable = Array.isArray(at.body) ? declared(at.body, name) : undefined

        if (variable !== undefined) return variable
      }

      return undefined
    }

    const typedSpread = (node, property) =>
      property.type === "SpreadElement" &&
      property.argument.type === "Identifier" &&
      isSchemaType(declaration(node, property.argument.name)?.typeAnnotation)

    const widens = (node) =>
      node.properties.some((p) => typedSpread(node, p)) && node.properties.some((p) => p.type === "Property")

    return {
      Program(node) {
        imported = schemaImports(node, ENTITY_SOURCE)
      },
      "ObjectExpression:exit"(node) {
        if (annotated(node) || widens(node)) report(context, "no-entity-build", node, message)
      },
    }
  },
}
