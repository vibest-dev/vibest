import { specifierOf } from "../imports/shared.mjs"
import { normalized } from "../shared.mjs"

const styling = /^(@base-ui\/react(\/|$)|tailwind-merge$|class-variance-authority$|@vibest\/ui\/)/u

const styleAttributes = new Set(["className", "style"])

const message =
  "Views compose @vibest/ui and hold no styles: import only the @vibest/ui entry, and give a new look a component or variant in packages/ui."

export const noViewStyle = {
  create(context) {
    if (!normalized(context).includes("/apps/vibest-web/src/")) return {}

    const fromSource = (node) => {
      const source = specifierOf(node.source)

      if (source !== undefined && styling.test(source)) context.report({ node, message })
    }

    return {
      ImportDeclaration: fromSource,
      ExportNamedDeclaration: fromSource,
      ExportAllDeclaration: fromSource,
      ImportExpression: fromSource,
      JSXAttribute(node) {
        if (node.name.type === "JSXIdentifier" && styleAttributes.has(node.name.name)) context.report({ node, message })
      },
    }
  },
}
