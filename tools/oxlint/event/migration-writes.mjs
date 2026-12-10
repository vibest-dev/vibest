import { Predicate } from "effect"

import { normalized } from "./shared.mjs"

const statement =
  /(?<!DO |BEFORE )\b(?:INSERT (?:OR \w+ )?INTO|UPDATE|DELETE FROM|ALTER TABLE|CREATE TABLE(?: IF NOT EXISTS)?|DROP TABLE(?: IF EXISTS)?|DROP INDEX(?: IF EXISTS)?|DROP TRIGGER(?: IF EXISTS)?|CREATE (?:UNIQUE )?INDEX(?: IF NOT EXISTS)? \w+ ON) +"?(\w*)/g

const unprojected = ["event", "event_sequence", "kv", "migration", "automation"]

const allowed = (name) => unprojected.some((table) => name === table || name.startsWith(`${table}_`))

const message =
  "A migration changes only the log (event, event_sequence), kv, migration and the operational automation table; the read model is rebuilt from the log at open."

export const migrationWrites = {
  create(context) {
    if (!normalized(context).includes("/packages/core/src/database/migration")) return {}

    const check = (node, text) => {
      if (!Predicate.isString(text)) return

      for (const [, name] of text.matchAll(statement)) if (!allowed(name)) context.report({ node, message })
    }

    return {
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked),
    }
  },
}
