import path from "node:path"

import { normalized } from "../shared.mjs"
import { specifierOf } from "./shared.mjs"

const BUILTIN_PACKAGES = new Set([
  "core",
  "server",
  "platform-bun",
  "plugin",
  "plugin-builtins",
  "plugin-harnesses",
  "plugin-idle-stop",
  "plugin-report-reminder",
  "runtime-herdr",
  "runtime-herdr-core",
  "runtime-rex",
  "testkit",
])

const isInternal = (source) => /^@vibest\/plugin\/(?!$)/.test(source)

const isTest = (file) => /\/(test|fakes)\//.test(file) || /\.test\.[cm]?[jt]sx?$/.test(file) || /\/e2e\//.test(file)

export const pluginBuiltin = {
  create(context) {
    const file = normalized(context)
    const owner = /\/packages\/([^/]+)\//.exec(file)?.[1]
    const isPublicSource = /\/packages\/plugin\/src\/public\/(?!adapter\.ts$)/.test(file)

    const mayImportInternal =
      isTest(file) ||
      (owner !== undefined && BUILTIN_PACKAGES.has(owner)) ||
      file.includes("/packages/cli/src/vibestd/")

    const check = (node) => {
      const source = specifierOf(node.source)

      if (source === undefined) return

      if (isInternal(source) && !mayImportInternal) {
        context.report({
          node,
          message: `${source} is the workspace-only built-in plugin context: only vibest's built-in integrations import it; a plugin uses @vibest/plugin.`,
        })

        return
      }

      if (isPublicSource && source.startsWith(".")) {
        const target = path.posix.resolve(path.posix.dirname(file), source)

        if (!/\/packages\/plugin\/src\/(public\/|domain\.ts$)/.test(target))
          context.report({
            node,
            message: "The public plugin API imports only src/public and src/domain.ts, never the built-in context.",
          })
      }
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
