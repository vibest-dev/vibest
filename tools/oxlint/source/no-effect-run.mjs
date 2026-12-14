import { normalized } from "../shared.mjs"

const boundaries = [
  "/packages/cli/src/vibestd/",
  "/packages/harness-opencode/src/server.ts",
  "/packages/harness-pi/src/pi.ts",
  "/packages/plugin/src/public/adapter.ts",
]

const pending = [
  "/packages/core/src/plugin/host.ts",
  "/packages/core/src/plugin/sources.ts",
  "/packages/mcp/src/client.ts",
  "/packages/mcp/src/oauth.ts",
  "/packages/mcp/src/oauth-callback.ts",
  "/packages/mcp/src/oauth-fetch.ts",
  "/packages/mcp/src/stdio.ts",
  "/packages/server/src/shutdown-deadline.ts",
]

const runner = /^run(Sync|Promise|Fork)(Exit)?(With)?$/u

const message = "Effect code does not leave Effect to run Effect: yield the effect, or fork it into a scope."

export const noEffectRun = {
  create(context) {
    const file = normalized(context)

    if (!/\/packages\/[^/]+\/src\//u.test(file) || [...boundaries, ...pending].some((part) => file.includes(part)))
      return {}

    return {
      MemberExpression(node) {
        if (node.object.type === "Identifier" && node.object.name === "Effect" && runner.test(node.property.name ?? ""))
          context.report({ node, message })
      },
      ImportSpecifier(node) {
        if (node.parent.source.value === "effect/Effect" && runner.test(node.imported.name ?? ""))
          context.report({ node, message })
      },
    }
  },
}
