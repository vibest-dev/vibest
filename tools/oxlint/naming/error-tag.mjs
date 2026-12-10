import { Predicate } from "effect"

import { isContract, RULES } from "./shared.mjs"

const isTaggedError = (callee) =>
  callee?.type === "CallExpression" &&
  ["TaggedError", "TaggedErrorClass", "GuidedError"].includes(callee.callee?.property?.name ?? callee.callee?.name)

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
          tag.value.endsWith("Error")
        )
          context.report({ node: tag, message })
      },
    }
  },
}
