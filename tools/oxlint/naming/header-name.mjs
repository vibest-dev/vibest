import { Predicate } from "effect"

import { normalized } from "../shared.mjs"

const RULES = ".agents/rules/identity-context.md"
const SCOPE = /\/(packages\/[^/]+\/(src|fakes)|apps\/[^/]+\/src|e2e\/src|tools\/[^/]+\/src)\//
const EXEMPT = /\/packages\/protocol\/src\/headers\.ts$|\/test\/|\.test\.[a-z]+$/
const NAME = /^(vibest-[a-z]+(-[a-z]+)*|x-[a-z0-9]+(-[a-z0-9]+)*)$/
const LINE = /(^|["'\s])(vibest|x)-[a-z0-9]+(-[a-z0-9]+)*: /
const HEADER_METHODS = new Set(["get", "set", "has", "append", "delete", "remove", "getHeader", "setHeader"])

const keyName = (key) => (key.type === "Identifier" ? undefined : Predicate.isString(key.value) ? key.value : undefined)

export const headerName = {
  create(context) {
    const file = normalized(context)

    if (!SCOPE.test(file) || EXEMPT.test(file)) return {}
    const message = `A request header is declared once in packages/protocol/src/headers.ts and used through its constant (${RULES}).`

    const named = (value) => Predicate.isString(value) && NAME.test(value) && value.startsWith("vibest-")

    return {
      Property(node) {
        if (!node.computed && named(keyName(node.key))) context.report({ node: node.key, message })
      },
      Literal(node) {
        if (Predicate.isString(node.value) && LINE.test(node.value)) context.report({ node, message })
      },
      TemplateElement(node) {
        if (LINE.test(node.value.raw)) context.report({ node, message })
      },
      CallExpression(node) {
        const callee = node.callee
        const first = node.arguments[0]

        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          HEADER_METHODS.has(callee.property.name) &&
          first?.type === "Literal" &&
          Predicate.isString(first.value) &&
          NAME.test(first.value)
        )
          context.report({ node: first, message })
      },
    }
  },
}
