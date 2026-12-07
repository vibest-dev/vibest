import { Predicate } from "effect"

import { isSource, normalized } from "./shared.mjs"

const eventTable = /\b(FROM|JOIN) event\b/
const position = /\bposition\b/

const ledgerFiles = ["/packages/core/src/bus.ts", "/packages/core/src/database/schema.sql.ts"]

const migrationFolder = "/packages/core/src/database/migration/"

export const eventReads = {
  create(context) {
    const file = normalized(context)

    if (!isSource(file) || ledgerFiles.some((part) => file.endsWith(part)) || file.includes(migrationFolder)) return {}
    const message = "Only the bus reads the event table and its local position."

    const check = (node, text) => {
      if (Predicate.isString(text) && (eventTable.test(text) || position.test(text))) context.report({ node, message })
    }

    return {
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked),
      Identifier: (node) => check(node, node.name),
    }
  },
}
