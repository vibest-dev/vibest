import { Predicate } from "effect"

import { isSource, isSqlBuilder, normalized } from "./shared.mjs"

const sqlQueryText = /\b(SELECT|PRAGMA)\s+/

const sqlAllowed = (file) =>
  file.includes("/packages/core/src/database/") ||
  file.includes("/packages/core/src/import/") ||
  file.endsWith("/packages/core/src/bus.ts") ||
  file.endsWith("/packages/core/src/effect/platform.ts") ||
  /\/packages\/core\/src\/[^/]+\/(?:sql[^/]*|store|projector)\.ts$/.test(file)

const sqlBoundaryMessage =
  "SQL and SqlClient belong only in database/**, */sql*.ts, */store.ts, */projector.ts, bus.ts, and import/**."

export const sqlBoundary = {
  create(context) {
    const file = normalized(context)

    if (!isSource(file) || !file.includes("/packages/core/src/") || sqlAllowed(file)) return {}

    const checkText = (node, text) => {
      if (Predicate.isString(text) && sqlQueryText.test(text)) context.report({ node, message: sqlBoundaryMessage })
    }

    return {
      ImportDeclaration(node) {
        const source = node.source?.value

        if (Predicate.isString(source) && (source === "effect/sql" || source.startsWith("effect/sql/")))
          context.report({ node, message: sqlBoundaryMessage })
      },
      TaggedTemplateExpression(node) {
        if (isSqlBuilder(node.tag)) context.report({ node, message: sqlBoundaryMessage })
      },
      Literal: (node) => checkText(node, node.value),
      TemplateElement: (node) => checkText(node, node.value.cooked),
    }
  },
}
