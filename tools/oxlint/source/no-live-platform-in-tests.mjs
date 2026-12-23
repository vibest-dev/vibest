import { normalized } from "../shared.mjs"

const contractTests = [
  "/packages/core/test/list-models-descendant.test.ts",
  "/packages/core/test/turns-git.test.ts",
  "/packages/plugin-harnesses/test/harness-locate.test.ts",
  "/packages/herdr-core-sdk/test/client.test.ts",
  "/packages/herdr-sdk/test/client.test.ts",
  "/packages/runtime-herdr-core/test/notices.test.ts",
  "/packages/runtime-herdr/test/runtime-herdr.test.ts",
  "/packages/runtime-herdr/test/runtime-herdr-machines.test.ts",
  "/packages/cli/test/integration/server/http-fixture.ts",
]

const platform = /^@effect\/platform-(bun|node|node-shared)(\/|$)/u

const files = new Set(["BunFileSystem", "BunPath", "NodeFileSystem", "NodePath"])

const message =
  "Tests take fakes, not live platform services: use @vibest/core/fakes/spawner for processes. A temp-dir test may import only the platform FileSystem and Path."

export const noLivePlatformInTests = {
  create(context) {
    const file = normalized(context)

    if (!/\/packages\/[^/]+\/(test|fakes)\//u.test(file) || contractTests.some((part) => file.endsWith(part))) return {}

    return {
      ImportDeclaration(node) {
        if (!platform.test(node.source.value)) return

        const live = node.specifiers.filter(
          (specifier) => specifier.type !== "ImportSpecifier" || !files.has(specifier.imported.name),
        )

        if (live.length > 0 || node.specifiers.length === 0) context.report({ node, message })
      },
    }
  },
}
