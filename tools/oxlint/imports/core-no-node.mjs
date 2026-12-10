import { normalized } from "../shared.mjs"
import { isBuiltin, specifierOf } from "./shared.mjs"

export const coreNoNode = {
  create(context) {
    const file = normalized(context)

    if (!file.includes("/packages/core/src/")) return {}

    const message =
      "Core reaches the platform only through Effect services. A node import belongs in the platform layer."

    const refused = (source) => source !== undefined && (isBuiltin(source) || source.startsWith("bun:"))

    const report = (node, source) => {
      if (!refused(source)) return

      context.report({ node, message })
    }

    const fromSource = (node) => {
      report(node, specifierOf(node.source))
    }

    return {
      ImportDeclaration: fromSource,
      ExportNamedDeclaration: fromSource,
      ExportAllDeclaration: fromSource,
      ImportExpression: fromSource,
      TSImportType(node) {
        report(node, specifierOf(node.source))
      },
      CallExpression(node) {
        const callee = node.callee

        if (callee?.type !== "Identifier" || callee.name !== "require" || node.arguments?.length !== 1) return

        report(node, specifierOf(node.arguments[0]))
      },
    }
  },
}
