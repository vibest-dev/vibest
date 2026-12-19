import { Location, LocationNotFound } from "@vibest/schema/location"
import { NotInRepository } from "@vibest/schema/session"
import { Vcs } from "@vibest/schema/vcs"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const error = [Forbidden, LocationNotFound, NotInRepository]

const endpoints = HttpApiGroup.make("server.vcs")
  .add(
    HttpApiEndpoint.get("vcs.get", "/api/vcs", { query: Location.Query, success: Vcs.Info, error }).pipe(
      described("The current and default branch of a location's git repository", "agent"),
    ),
  )
  .add(
    HttpApiEndpoint.get("vcs.base", "/api/vcs/base", { query: Location.Query, success: Vcs.BaseAnswer, error }).pipe(
      described("The branch a location's current branch was created from, to review it against", "agent", {
        description:
          "From the branch's creation in the reflog, or the default branch when on it; null when neither tells, so the caller asks for a base.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("vcs.status", "/api/vcs/status", {
      query: Location.Query,
      success: Page("VcsStatusPage", Vcs.FileStatus, { location: Location.Info }),
      error,
    }).pipe(described("Uncommitted changes of a location, with line counts", "agent")),
  )
  .add(
    HttpApiEndpoint.get("vcs.diff", "/api/vcs/diff", {
      query: Vcs.DiffQuery,
      success: Page("VcsDiffPage", Vcs.FileDiff, { location: Location.Info }),
      error,
    }).pipe(
      described("The changes of a location as one patch per file", "agent", {
        description:
          "working: HEAD to the working copy; branch: the merge-base with base (default: the default branch) to the working copy; committed: that merge-base to HEAD. Untracked files are included in working and branch.",
      }),
    ),
  )

export type VcsEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const VcsGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "vcs",
      description: "Git state of a location: branches, review base, uncommitted changes and diffs",
    }),
  )
