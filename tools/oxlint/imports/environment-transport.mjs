import path from "node:path"

import { normalized } from "../shared.mjs"
import { specifierOf } from "./shared.mjs"

const SCOPE = /\/packages\/(core|server)\/src\//
const ENVIRONMENT = /\/packages\/(core|server)\/src\/environment\//
const LINK = "/packages/core/src/environment/link.ts"

const transport = (file, source) => {
  if (source === "@vibest/client/pipe" || source === "@vibest/core/environment/link") return true

  if (!source.startsWith(".")) return false

  return path.posix.resolve(path.posix.dirname(file), source).endsWith(LINK)
}

export const environmentTransport = {
  create(context) {
    const file = normalized(context)

    if (!SCOPE.test(file) || ENVIRONMENT.test(file)) return {}

    const check = (node) => {
      const source = specifierOf(node.source)

      if (source === undefined || !transport(file, source)) return
      context.report({
        node,
        message:
          "Only the environment code speaks to another vibestd: the pipe client and the Link interface are imported only under packages/core/src/environment/ and packages/server/src/environment/; reach another environment through Environments, Remote or Edges (docs/design/multi-environment.md).",
      })
    }

    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
      TSImportType: check,
    }
  },
}
