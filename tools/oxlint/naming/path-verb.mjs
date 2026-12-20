import { Predicate } from "effect"

import { isContract, RULES } from "./shared.mjs"

const VERBS = new Set([
  "list",
  "ls",
  "get",
  "create",
  "new",
  "add",
  "update",
  "edit",
  "set",
  "delete",
  "remove",
  "rm",
  "open",
  "locate",
  "info",
  "find",
  "fetch",
])

const FROM_OPENCODE = new Set(["/api/fs/find"])

export const pathVerb = {
  create(context) {
    if (!isContract(context)) return {}
    const message = `A path names the collection and the resource; the method says the verb (${RULES} section 3).`

    return {
      Literal(node) {
        if (
          Predicate.isString(node.value) &&
          node.value.startsWith("/api/") &&
          !FROM_OPENCODE.has(node.value) &&
          node.value.split("/").some((segment) => VERBS.has(segment))
        )
          context.report({ node, message })
      },
    }
  },
}
