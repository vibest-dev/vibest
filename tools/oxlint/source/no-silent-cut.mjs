import { normalized } from "../shared.mjs"

const scopes = [
  "/packages/core/src/",
  "/packages/server/src/",
  "/packages/codemode/src/",
  "/packages/mcp/src/",
  "/packages/schema/src/",
  "/packages/cli/src/",
  "/apps/vibest-herdr-app-layout/src/",
]

const owners = ["/packages/schema/src/text.ts", "/packages/core/src/tool-output.ts", "/packages/core/src/spill.ts"]

const keptAsTheyAre = [
  "/apps/vibest-herdr-app-layout/src/shared/watch-state.ts",
  "/apps/vibest-herdr-app-layout/src/shared/session-ui.ts",
  "/apps/vibest-herdr-app-layout/src/shared/project-mark.ts",
  "/packages/server/src/observability.ts",
]

const cutMethods = new Set(["slice", "substring", "substr"])

const limitName = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^[A-Z]{2,}$/

const isLimit = (node) =>
  (node.type === "Identifier" && limitName.test(node.name)) ||
  (node.type === "UnaryExpression" && node.operator === "-" && isLimit(node.argument))

export const noSilentCut = {
  create(context) {
    const file = normalized(context)

    if (
      !scopes.some((scope) => file.includes(scope)) ||
      [...owners, ...keptAsTheyAre].some((owner) => file.endsWith(owner)) ||
      file.endsWith(".test.ts")
    )
      return {}

    return {
      CallExpression(node) {
        const callee = node.callee

        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          cutMethods.has(callee.property.name) &&
          node.arguments.some(isLimit)
        )
          context.report({
            node,
            message: `A cut at a limit goes through Text.cut, Text.firstLine or Text.cap from @vibest/schema/text, which never split a character and always mark the cut; a value too large to return inline goes through the spill (${callee.property.name}).`,
          })
      },
    }
  },
}
