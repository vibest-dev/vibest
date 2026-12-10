import path from "node:path"

import { normalized } from "../shared.mjs"
import { specifierOf } from "./shared.mjs"

const SCOPE = /\/packages\/(core|server)\/src\//
const MACHINE = /\/packages\/(core|server)\/src\/machine\//
const LINK = "/packages/core/src/machine/link.ts"

const transport = (file, source) => {
  if (source === "@vibest/client/pipe" || source === "@vibest/core/machine/link") return true

  if (!source.startsWith(".")) return false

  return path.posix.resolve(path.posix.dirname(file), source).endsWith(LINK)
}

export const machineTransport = {
  create(context) {
    const file = normalized(context)

    if (!SCOPE.test(file) || MACHINE.test(file)) return {}

    const check = (node) => {
      const source = specifierOf(node.source)

      if (source === undefined || !transport(file, source)) return
      context.report({
        node,
        message:
          "Only the machine code speaks to another vibestd: the pipe client and the Link interface are imported only under packages/core/src/machine/ and packages/server/src/machine/; reach another machine through Machines, Remote or Edges (docs/design/multi-machine.md).",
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
