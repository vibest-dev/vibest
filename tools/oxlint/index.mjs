import { coreNoNode } from "./imports/core-no-node.mjs"
import { nodeImportStyle } from "./imports/node-import-style.mjs"
import { packageImports } from "./imports/package-imports.mjs"
import { eventReads } from "./ledger/event-reads.mjs"
import { noBackgroundLoop } from "./ledger/no-background-loop.mjs"
import { noPayloadSql } from "./ledger/no-payload-sql.mjs"
import { projectorWrites } from "./ledger/projector-writes.mjs"
import { sqlBoundary } from "./ledger/sql-boundary.mjs"
import { noComments } from "./source/no-comments.mjs"
import { noModuleLet } from "./source/no-module-let.mjs"
import { noRestrictedDisable } from "./source/no-restricted-disable.mjs"
import { noSrcTests } from "./source/no-src-tests.mjs"

export default {
  meta: { name: "vibest" },
  rules: {
    "node-import-style": nodeImportStyle,
    "no-restricted-disable": noRestrictedDisable,
    "no-comments": noComments,
    "event-reads": eventReads,
    "no-payload-sql": noPayloadSql,
    "projector-writes": projectorWrites,
    "no-background-loop": noBackgroundLoop,
    "sql-boundary": sqlBoundary,
    "no-module-let": noModuleLet,
    "no-src-tests": noSrcTests,
    "package-imports": packageImports,
    "core-no-node": coreNoNode,
  },
}
