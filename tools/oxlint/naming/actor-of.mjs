import { normalized } from "../shared.mjs"
import { RULES } from "./shared.mjs"

const SCOPE = /\/packages\/server\/src\//
const PRODUCER = /\/packages\/server\/src\/handlers\/caller\.ts$/
const CALLER_KINDS = new Set(["agent", "session", "user"])

const WRAPPERS = new Set(["TSAsExpression", "TSSatisfiesExpression"])

const unwrapped = (node) => (WRAPPERS.has(node.type) ? unwrapped(node.expression) : node)

const typeKey = (property) =>
  property.type === "Property" &&
  !property.computed &&
  property.key.type === "Identifier" &&
  property.key.name === "type" &&
  unwrapped(property.value).type === "Literal" &&
  CALLER_KINDS.has(unwrapped(property.value).value)

export const actorOf = {
  create(context) {
    const file = normalized(context)

    if (!SCOPE.test(file) || PRODUCER.test(file)) return {}
    const message = `vibestd turns a caller into the Actor it records only in actorOf (packages/server/src/handlers/caller.ts); use actor or actorOf there (${RULES} section 4).`

    return {
      ObjectExpression(node) {
        const found = node.properties.find(typeKey)

        if (found !== undefined) context.report({ node: found, message })
      },
    }
  },
}
