import module from "node:module"

import { Predicate } from "effect"

import { ledgerAccessRules } from "./ledger-access.mjs"
import { noComments } from "./no-comments.mjs"
import { noModuleLet } from "./no-module-let.mjs"
import { noRestrictedDisable } from "./no-restricted-disable.mjs"
import { noSrcTests } from "./no-src-tests.mjs"
import { packageImports, specifierOf } from "./package-imports.mjs"

const { isBuiltin } = module

const bareName = (source) => source.replace(/^node:/, "")
const camelize = (s) => s.replace(/[/_](\w)/g, (_, c) => c.toUpperCase())
const firstSegment = (source) => bareName(source).split("/")[0]

const canonicalNames = (declarations) => {
  const byFirst = new Map()

  for (const d of declarations) {
    const first = firstSegment(d.source)

    if (!byFirst.has(first)) byFirst.set(first, new Set())
    byFirst.get(first).add(bareName(d.source))
  }

  return (source) => {
    const bare = bareName(source)
    const first = firstSegment(source)
    const contested = byFirst.get(first).size > 1 && bare !== first

    return camelize(contested ? bare : first)
  }
}

const nodeImportStyle = {
  create(context) {
    const declarations = []

    const reexport = (node) => {
      const source = node.source?.value

      if (!Predicate.isString(source) || !isBuiltin(source) || node.exportKind === "type") return

      if (node.specifiers?.length > 0 && node.specifiers.every((s) => s.exportKind === "type")) return
      context.report({
        node,
        message: `Do not re-export from Node builtins: import ${camelize(firstSegment(source))} from "node:${bareName(source)}" where it is used.`,
      })
    }

    return {
      ImportDeclaration(node) {
        const source = node.source.value

        if (!Predicate.isString(source) || !isBuiltin(source)) return

        if (node.importKind === "type") return

        declarations.push({ source, node })

        const short = camelize(firstSegment(source))

        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportSpecifier" && specifier.importKind !== "type") {
            context.report({
              node: specifier,
              message: `Use a default import for Node builtins: import ${short} from "node:${bareName(source)}", then call ${short}.<member> at the use site.`,
            })
          } else if (specifier.type === "ImportNamespaceSpecifier") {
            context.report({
              node: specifier,
              message: `Use a default import for Node builtins, not a namespace import: import ${short} from "node:${bareName(source)}".`,
            })
          }
        }
      },

      ExportNamedDeclaration: reexport,
      ExportAllDeclaration: reexport,

      "Program:exit"() {
        const expectedFor = canonicalNames(declarations)

        for (const { source, node } of declarations) {
          const def = node.specifiers.find((s) => s.type === "ImportDefaultSpecifier")

          if (!def) continue
          const expected = expectedFor(source)

          if (def.local.name !== expected) {
            context.report({
              node: def,
              message: `Import "${source}" under its canonical name: import ${expected} from "node:${bareName(source)}".`,
            })
          }
        }
      },
    }
  },
}

const coreNoNode = {
  create(context) {
    const file = context.filename.replaceAll("\\", "/")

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

export default {
  meta: { name: "vibest" },
  rules: {
    "node-import-style": nodeImportStyle,
    "no-restricted-disable": noRestrictedDisable,
    "no-comments": noComments,
    ...ledgerAccessRules,
    "no-module-let": noModuleLet,
    "no-src-tests": noSrcTests,
    "package-imports": packageImports,
    "core-no-node": coreNoNode,
  },
}
