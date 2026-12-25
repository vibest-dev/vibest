import { Predicate } from "effect"

import { approvedOperations, isSource, isSqlBuilder, normalized } from "./shared.mjs"

const writeStatement = /INSERT INTO|UPDATE |DELETE FROM/

const writers = [
  "/packages/core/src/bus.ts",
  "/packages/core/src/project/projector.ts",
  "/packages/core/src/session/projector.ts",
  "/packages/core/src/remote/projector.ts",
  "/packages/core/src/issue/projector.ts",
  "/packages/core/src/attention/projector.ts",
  "/packages/core/src/automation/sql.ts",
  "/packages/core/src/device/store.ts",
  "/packages/core/src/workflow/sql.ts",
  "/packages/core/src/database/schema.sql.ts",
  "/packages/core/src/database/migration",
]

const openingWrite = {
  file: "/packages/core/src/database/database.ts",
  count: 1,
  accepts: (text) => text.trim() === "UPDATE kv SET value = value WHERE key = ''",
}

const writeMessage = "Only the bus, the projectors, the schema and migrations write tables."

export const projectorWrites = {
  create(context) {
    const file = normalized(context)

    if (!isSource(file) || writers.some((part) => file.includes(part))) return {}
    const approvedWrite = approvedOperations(file, [openingWrite])

    const check = (node, text) => {
      if (Predicate.isString(text) && writeStatement.test(text) && !approvedWrite(text))
        context.report({ node, message: writeMessage })
    }

    return {
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked),
      CallExpression(node) {
        const callee = node.callee

        if (
          callee.type === "MemberExpression" &&
          isSqlBuilder(callee.object) &&
          ["insert", "update"].includes(callee.property.name)
        )
          context.report({ node, message: writeMessage })
      },
    }
  },
}
