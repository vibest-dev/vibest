import { Files } from "@vibest/core/files"
import { Location } from "@vibest/core/location"
import { VibestApi } from "@vibest/protocol/api"
import { FileNotFound } from "@vibest/schema/files"
import { Location as LocationSchema } from "@vibest/schema/location"
import { pageReply } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { FileResponse } from "../file-response.ts"
import * as CallerChecks from "./caller.ts"

const READ_PREFIX = "/api/fs/read/"

const fileOf = (url: string) => {
  const raw = url.split("?")[0]!.slice(url.indexOf(READ_PREFIX) + READ_PREFIX.length)

  return Effect.try({ try: () => decodeURIComponent(raw), catch: () => new FileNotFound({ path: raw }) })
}

export const FsHandler = HttpApiBuilder.group(VibestApi, "server.fs", (handlers) =>
  Effect.gen(function* () {
    const { inOwnProject } = yield* CallerChecks.Service
    const location = yield* Location.Service
    const files = yield* Files.Service

    const at = (method: "fs.read" | "fs.find", query: LocationSchema.Query) =>
      location.resolve(LocationSchema.refOf(query)).pipe(Effect.tap((where) => inOwnProject(method, where.projectId)))

    return handlers
      .handleRaw("fs.read", ({ request, query }) =>
        Effect.gen(function* () {
          const where = yield* at("fs.read", query)
          const opened = yield* files.read(where.directory, yield* fileOf(request.url))

          return FileResponse.serve(request, opened)
        }),
      )
      .handle("fs.find", ({ query }) =>
        Effect.gen(function* () {
          const where = yield* at("fs.find", query)

          const data = yield* files.find(where.directory, { query: query.query, type: query.type, limit: query.limit })

          return { location: where.info, ...pageReply({ data }) }
        }),
      )
  }),
)
