import { Files } from "@vibest/core/files"
import { Location } from "@vibest/core/location"
import { Secret } from "@vibest/core/secret/secret"
import { VibestApi } from "@vibest/protocol/api"
import { Location as LocationSchema } from "@vibest/schema/location"
import { pageReply, pageRequest } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { FileResponse } from "../file-response.ts"
import { redactsFor } from "../middleware/redact-response.ts"
import * as CallerChecks from "./caller.ts"

export const FsHandler = HttpApiBuilder.group(VibestApi, "server.fs", (handlers) =>
  Effect.gen(function* () {
    const { inOwnProject } = yield* CallerChecks.Service
    const location = yield* Location.Service
    const files = yield* Files.Service
    const secrets = yield* Secret.Service

    const at = (method: "fs.read" | "fs.find", query: LocationSchema.Query) =>
      location.resolve(LocationSchema.refOf(query)).pipe(Effect.tap((where) => inOwnProject(method, where.projectId)))

    return handlers
      .handleRaw("fs.read", ({ request, query }) =>
        Effect.gen(function* () {
          const where = yield* at("fs.read", query)
          const opened = yield* files.read(where.directory, query.path)

          const shown = redactsFor(request.headers) ? yield* FileResponse.redacted(opened, secrets.redact) : opened

          return FileResponse.serve(request, shown)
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
  }),
)
