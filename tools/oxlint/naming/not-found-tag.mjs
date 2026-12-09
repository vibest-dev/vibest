import { Predicate } from "effect"

import { isContract, RULES } from "./shared.mjs"

const missing = /^(NoSuch|NotFound)[A-Z]|^Unknown(?!Error$)[A-Z]|.NotFound[A-Z]/

const STABLE_TAGS = new Set(["NoSuchSession"])

const isTaggedError = (callee) =>
  callee?.type === "CallExpression" &&
  ["TaggedError", "TaggedErrorClass"].includes(callee.callee?.property?.name ?? callee.callee?.name)

export const notFoundTag = {
  create(context) {
    if (!isContract(context)) return {}
    const message = `An error for a missing entity is tagged <Entity>NotFound (${RULES} section 4).`

    return {
      CallExpression(node) {
        const tag = node.arguments[0]

        if (
          isTaggedError(node.callee) &&
          tag?.type === "Literal" &&
          Predicate.isString(tag.value) &&
          missing.test(tag.value) &&
          !STABLE_TAGS.has(tag.value)
        )
          context.report({ node: tag, message })
      },
    }
  },
}
