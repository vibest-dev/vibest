import { Location } from "@vibest/core/location"
import { Vcs } from "@vibest/core/vcs"
import { VibestApi } from "@vibest/protocol/api"
import { Location as LocationSchema } from "@vibest/schema/location"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const VcsHandler = HttpApiBuilder.group(VibestApi, "server.vcs", (handlers) =>
  Effect.gen(function* () {
    const { inOwnProject } = yield* CallerChecks.Service
    const location = yield* Location.Service
    const vcs = yield* Vcs.Service

    const at = (method: "vcs.get" | "vcs.base" | "vcs.status" | "vcs.diff", query: LocationSchema.Query) =>
      location.resolve(LocationSchema.refOf(query)).pipe(Effect.tap((where) => inOwnProject(method, where.projectId)))

    return handlers
      .handle("vcs.get", ({ query }) =>
        Effect.gen(function* () {
          const where = yield* at("vcs.get", query)

          return { location: where.info, ...(yield* vcs.info(where.directory)) }
        }),
      )
      .handle("vcs.base", ({ query }) =>
        Effect.gen(function* () {
          const where = yield* at("vcs.base", query)

          return { location: where.info, base: yield* vcs.base(where.directory) }
        }),
      )
      .handle("vcs.status", ({ query }) =>
        Effect.gen(function* () {
          const where = yield* at("vcs.status", query)

          return { location: where.info, ...pageReply({ data: yield* vcs.status(where.directory) }) }
        }),
      )
      .handle("vcs.diff", ({ query }) =>
        Effect.gen(function* () {
          const where = yield* at("vcs.diff", query)

          const data = yield* vcs.diff(where.directory, query.mode, {
            base: query.base,
            context: query.context,
            untracked: query.untracked,
          })

          return { location: where.info, ...pageReply({ data }) }
        }),
      )
  }),
)
