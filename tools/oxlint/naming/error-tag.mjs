import { Predicate } from "effect"

import { isContract, RULES } from "./shared.mjs"

const isTaggedError = (callee) =>
  callee?.type === "CallExpression" &&
  ["TaggedError", "TaggedErrorClass", "GuidedError"].includes(callee.callee?.property?.name ?? callee.callee?.name)

const FROZEN = new Set(["InvalidRequestError"])

export const errorTag = {
  create(context) {
    if (!isContract(context)) return {}
    const message = `An error tag has no Error suffix (${RULES} section 4, R9).`

    return {
      CallExpression(node) {
        const tag = node.arguments[0]

        if (
          isTaggedError(node.callee) &&
          tag?.type === "Literal" &&
          Predicate.isString(tag.value) &&
          tag.value.endsWith("Error") &&
          !FROZEN.has(tag.value)
        )
          context.report({ node: tag, message })
      },
    }
  },
}
