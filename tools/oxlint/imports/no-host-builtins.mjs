import { normalized } from "../shared.mjs"
import { specifierOf } from "./shared.mjs"

const allowed = [
  "/packages/cli/src/vibestd/",
  "/packages/harness-kilo/src/server.ts",
  "/packages/harness-kilo/src/tui.ts",
  "/packages/harness-opencode/src/server.ts",
  "/packages/harness-opencode/src/tui.ts",
  "/packages/harness-pi/src/extension.ts",
  "/packages/harness-pi/src/pi.ts",
  "/packages/runtime-rex/src/node.ts",
]

const host =
  /^(node:)?(fs|fs\/promises|child_process|net|http|https|os|tls|dgram|worker_threads)$|^@effect\/platform-node(-shared)?(\/|$)/u

const processFacts = new Set(["env", "kill", "platform", "arch", "getuid"])

const message =
  "Package source reaches the host only through Effect services. A host import or process fact belongs in a platform adapter (*.bun.ts, *.node.ts), cli/src/vibestd or a harness entry."

export const noHostBuiltins = {
  create(context) {
    const file = normalized(context)

    if (
      !/\/packages\/[^/]+\/src\//u.test(file) ||
      /\.(bun|node)\.[cm]?[jt]sx?$/u.test(file) ||
      allowed.some((part) => file.includes(part))
    )
      return {}

    const core = file.includes("/packages/core/src/")

    const report = (node, source) => {
      if (!core && source !== undefined && host.test(source)) context.report({ node, message })
    }

    const fromSource = (node) => {
      report(node, specifierOf(node.source))
    }

    return {
      ImportDeclaration: fromSource,
      ExportNamedDeclaration: fromSource,
      ExportAllDeclaration: fromSource,
      ImportExpression: fromSource,
      MemberExpression(node) {
        if (
          node.object.type === "Identifier" &&
          node.object.name === "process" &&
          !node.computed &&
          processFacts.has(node.property.name)
        )
          context.report({ node, message })
      },
    }
  },
}
