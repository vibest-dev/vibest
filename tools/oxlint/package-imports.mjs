import path from "node:path"

import { Predicate } from "effect"

const allowed = {
  util: [],
  schema: [],
  plugin: ["@vibest/schema"],
  protocol: ["@vibest/schema"],
  client: ["@vibest/schema", "@vibest/protocol"],
  mcp: ["@vibest/util", "@vibest/schema", "@vibest/core"],
  codemode: ["@vibest/util", "@vibest/schema"],
  core: ["@vibest/util", "@vibest/schema", "@vibest/plugin"],
  server: ["@vibest/util", "@vibest/schema", "@vibest/plugin", "@vibest/core", "@vibest/protocol", "@vibest/client"],
  "platform-bun": [
    "@vibest/util",
    "@vibest/schema",
    "@vibest/plugin",
    "@vibest/mcp",
    "@vibest/codemode",
    "@vibest/core",
    "@vibest/client",
    "@vibest/server",
    "@vibest/plugin-builtins",
    "@vibest/herdr-sdk",
  ],
  "plugin-builtins": [
    "@vibest/plugin",
    "@vibest/plugin-harnesses",
    "@vibest/plugin-idle-stop",
    "@vibest/plugin-report-reminder",
    "@vibest/runtime-herdr",
    "@vibest/runtime-herdr-core",
    "@vibest/runtime-rex",
  ],
  "plugin-report-reminder": ["@vibest/plugin"],
  "plugin-idle-stop": ["@vibest/plugin"],
  cli: ["@vibest/schema", "@vibest/protocol", "@vibest/client", "=@vibest/server/serve", "#platform"],
  "plugin-harnesses": ["@vibest/plugin", "@vibest/schema"],
  "runtime-herdr-core": ["@vibest/plugin", "@vibest/schema", "@vibest/herdr-core-sdk"],
  "runtime-rex": ["@vibest/plugin"],
  "runtime-herdr": ["@vibest/plugin", "@vibest/schema", "@vibest/herdr-sdk"],
  "harness-claude": ["@vibest/schema", "@vibest/protocol"],
  "harness-pi": ["@vibest/schema", "@vibest/protocol", "@vibest/client"],
  "harness-agy": ["@vibest/schema"],
  "harness-grok": ["@vibest/schema"],
  "harness-opencode": ["@vibest/schema", "@vibest/client"],
  "herdr-sdk": [],
  "herdr-core-sdk": [],
  "tools/verify": ["@vibest/cli"],
}

const isWorkspace = (source) => /^(@vibest\/|#)/.test(source)

const isTestkit = (source) =>
  source === "@vibest/testkit" || source.startsWith("@vibest/testkit/") || /^@vibest\/[^/]+\/fakes\//.test(source)

const isTestFile = (file) =>
  /\/packages\/testkit\/src\//.test(file) ||
  /\/packages\/[^/]+\/fakes\//.test(file) ||
  (!/\/packages\/[^/]+\/src\//.test(file) && (/\/test\//.test(file) || /\.test\.[cm]?[jt]sx?$/.test(file)))

const permits = (entry, source) =>
  entry.startsWith("=") ? source === entry.slice(1) : source === entry || source.startsWith(`${entry}/`)

export const specifierOf = (source) => {
  if (Predicate.isString(source?.value)) return source.value

  if (source?.type === "TemplateLiteral" && source.expressions.length === 0) return source.quasis[0].value.cooked

  return undefined
}

export const packageImports = {
  create(context) {
    const file = context.filename.replaceAll("\\", "/")
    const match = /^(.*\/(?:packages\/([^/]+)|(tools\/verify)))\/(?:src|fakes)\//.exec(file)
    const allowTestkit = isTestFile(file)

    if (match === null && allowTestkit) return {}
    const [, root, packageName, tool] = match ?? []
    const name = packageName ?? tool
    const list = name === undefined ? undefined : allowed[name]

    const check = (node) => {
      const source = specifierOf(node.source)

      if (source === undefined) return

      if (!allowTestkit && isTestkit(source)) {
        context.report({
          node,
          message: `@vibest/testkit and a package's fakes/ are test-only and may only be imported under **/test/** or **/*.test.ts.`,
        })

        return
      }

      if (list === undefined) return

      if (source.startsWith(".")) {
        const target = path.posix.resolve(path.posix.dirname(file), source)

        if (!allowTestkit && target.startsWith(`${root}/fakes/`)) {
          context.report({
            node,
            message: `${name}'s fakes/ are test-only and may only be imported under **/test/** or **/*.test.ts.`,
          })

          return
        }

        if (target.startsWith(`${root}/`)) return
        context.report({ node, message: `A relative import stays inside ${name}: import another package by its name.` })

        return
      }

      if (!isWorkspace(source) || list.some((entry) => permits(entry, source))) return
      const names = list.map((entry) => entry.replace(/^=/, ""))
      context.report({
        node,
        message: `${name} imports ${names.length === 0 ? "no workspace package" : `only ${names.join(", ")}`}, not ${source} (architecture §2).`,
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
