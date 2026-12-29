import { Files } from "@vibest/core/files"
import { Location } from "@vibest/core/location"
import { VibestApi } from "@vibest/protocol/api"
import { Location as LocationSchema } from "@vibest/schema/location"
import { pageReply, pageRequest } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { FileResponse } from "../file-response.ts"
import * as CallerChecks from "./caller.ts"

export const FsHandler = HttpApiBuilder.group(VibestApi, "server.fs", (handlers) =>
  Effect.gen(function* () {
    const { userOnly } = yield* CallerChecks.Service
    const location = yield* Location.Service
    const files = yield* Files.Service

    const at = (method: "fs.read" | "fs.find", query: LocationSchema.Query) =>
      userOnly(method).pipe(Effect.andThen(location.resolve(LocationSchema.refOf(query))))

    return handlers
      .handleRaw("fs.read", ({ request, query }) =>
        Effect.gen(function* () {
          const where = yield* at("fs.read", query)
          const opened = yield* files.read(where.directory, query.path)

          return FileResponse.serve(request, opened)
        }),
      )
      .handle("fs.find", ({ query }) =>
        Effect.gen(function* () {
          const where = yield* at("fs.find", query)

          const page = yield* pageRequest(query)
          const found = yield* files.find(where.directory, { query: query.query, type: query.type }, page)

          return { location: where.info, ...pageReply(found) }
        }),
      )
      .handle("fs.directory.list", ({ query }) =>
        userOnly("fs.directory.list").pipe(
          Effect.andThen(files.listDirectories(query.directory)),
          Effect.map(({ data, directory, userHome }) => ({ ...pageReply({ data }), directory, userHome })),
        ),
      )
  }),
)
