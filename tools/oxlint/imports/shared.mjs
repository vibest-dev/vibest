import module from "node:module"

import { Predicate } from "effect"

const { isBuiltin } = module

export { isBuiltin }

export const specifierOf = (source) => {
  if (Predicate.isString(source?.value)) return source.value

  if (source?.type === "TemplateLiteral" && source.expressions.length === 0) return source.quasis[0].value.cooked

  return undefined
}
