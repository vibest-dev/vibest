import { Predicate } from "effect"

import { isContract, RULES } from "./shared.mjs"

const upper = /[a-z0-9]ID$/
const routeParameter = /:[A-Za-z]+ID\b/

const keyName = (key) => (key.type === "Identifier" ? key.name : Predicate.isString(key.value) ? key.value : undefined)

export const idSuffix = {
  create(context) {
    if (!isContract(context)) return {}
    const message = `An identifier field or path parameter ends in Id, never ID (${RULES} section 4).`

    const checkKey = (node) => {
      if (node.computed) return
      const name = keyName(node.key)

      if (name !== undefined && upper.test(name)) context.report({ node: node.key, message })
    }

    return {
      Property: checkKey,
      TSPropertySignature: checkKey,
      Literal(node) {
        if (Predicate.isString(node.value) && node.value.startsWith("/api/") && routeParameter.test(node.value))
          context.report({ node, message })
      },
    }
  },
}
