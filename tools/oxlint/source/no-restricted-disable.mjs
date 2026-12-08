import { parseDisableDirective } from "./shared.mjs"

const PROTECTED_RULES = new Set([
  "prefer-node-protocol",
  "node-import-style",
  "no-restricted-disable",
  "max-lines",
  "no-restricted-imports",
  "event-reads",
  "no-payload-sql",
  "projector-writes",
  "no-background-loop",
  "sql-boundary",
  "package-imports",
  "core-no-node",
  "no-comments",
  "no-module-let",
  "no-src-tests",
])

export const noRestrictedDisable = {
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const parsed = parseDisableDirective(comment.value)

          if (parsed === null) continue

          if (parsed.rules === null) {
            context.report({
              node: comment,
              message:
                "A blanket eslint/oxlint-disable also turns off the Node builtin import rules and max-lines. Name the rules to disable.",
            })
            continue
          }

          for (const rule of parsed.rules) {
            if (!PROTECTED_RULES.has(rule.split("/").pop())) continue
            context.report({
              node: comment,
              message: `Do not disable ${rule} with a comment. Fix the code instead of silencing the diagnostic.`,
            })
          }
        }
      },
    }
  },
}
