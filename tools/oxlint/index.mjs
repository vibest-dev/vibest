import { eventReads } from "./event/event-reads.mjs"
import { noBackgroundLoop } from "./event/no-background-loop.mjs"
import { noPayloadSql } from "./event/no-payload-sql.mjs"
import { projectorWrites } from "./event/projector-writes.mjs"
import { sqlBoundary } from "./event/sql-boundary.mjs"
import { coreNoNode } from "./imports/core-no-node.mjs"
import { environmentTransport } from "./imports/environment-transport.mjs"
import { noHostBuiltins } from "./imports/no-host-builtins.mjs"
import { nodeImportStyle } from "./imports/node-import-style.mjs"
import { packageImports } from "./imports/package-imports.mjs"
import { pluginBuiltin } from "./imports/plugin-builtin.mjs"
import { actorName } from "./naming/actor-name.mjs"
import { actorOf } from "./naming/actor-of.mjs"
import { errorTag } from "./naming/error-tag.mjs"
import { headerName } from "./naming/header-name.mjs"
import { idSuffix } from "./naming/id-suffix.mjs"
import { notFoundTag } from "./naming/not-found-tag.mjs"
import { pathVerb } from "./naming/path-verb.mjs"
import { serviceKey } from "./naming/service-key.mjs"
import { entityInSchema } from "./protocol/entity-in-schema.mjs"
import { noEntityBuild } from "./protocol/no-entity-build.mjs"
import { noComments } from "./source/no-comments.mjs"
import { noDependencyBags } from "./source/no-dependency-bags.mjs"
import { noEffectRun } from "./source/no-effect-run.mjs"
import { noLivePlatformInTests } from "./source/no-live-platform-in-tests.mjs"
import { noModuleLet } from "./source/no-module-let.mjs"
import { noRestrictedDisable } from "./source/no-restricted-disable.mjs"
import { noSilentCut } from "./source/no-silent-cut.mjs"
import { noSrcTests } from "./source/no-src-tests.mjs"
import { noViewStyle } from "./source/no-view-style.mjs"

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
    "no-view-style": noViewStyle,
    "no-live-platform-in-tests": noLivePlatformInTests,
    "no-silent-cut": noSilentCut,
    "no-effect-run": noEffectRun,
    "no-dependency-bags": noDependencyBags,
    "package-imports": packageImports,
    "plugin-builtin": pluginBuiltin,
    "core-no-node": coreNoNode,
    "no-host-builtins": noHostBuiltins,
    "environment-transport": environmentTransport,
    "id-suffix": idSuffix,
    "not-found-tag": notFoundTag,
    "error-tag": errorTag,
    "path-verb": pathVerb,
    "header-name": headerName,
    "service-key": serviceKey,
    "actor-name": actorName,
    "actor-of": actorOf,
    "entity-in-schema": entityInSchema,
    "no-entity-build": noEntityBuild,
  },
}
