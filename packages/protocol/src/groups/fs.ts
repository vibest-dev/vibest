import { FileNotFound, Files } from "@vibest/schema/files"
import { Location, LocationNotFound } from "@vibest/schema/location"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.fs")
  .add(
    HttpApiEndpoint.get("fs.read", "/api/fs/read/*", {
      query: Location.Query,
      success: Files.Content,
      error: [Forbidden, LocationNotFound, FileNotFound],
    }).pipe(
      described("Read a file of a session's worktree, a project's repository or a project folder", "agent", {
        description:
          "The file's bytes, the path after /api/fs/read/ relative to the location. ETag, Last-Modified, one Range (206, 416) and If-None-Match (304) work as in HTTP; a path outside the location is Forbidden.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("fs.find", "/api/fs/find", {
      query: Files.FindQuery,
      success: Page("FileFindPage", Files.Entry, { location: Location.Info }),
      error: [Forbidden, LocationNotFound],
    }).pipe(
      described("Find files and folders in a session's worktree, a project's repository or a project folder", "agent", {
        description: "Entries whose path contains the query, sorted by path, with size and modifiedAt.",
      }),
    ),
  )

export type FsEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const FsGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "fs",
      description: "Files of a location: a session's worktree, a project's repository or a project folder",
    }),
  )
