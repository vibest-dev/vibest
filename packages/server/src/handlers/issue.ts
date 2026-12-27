import { Remote } from "@vibest/core/environment/remote"
import { IssueStore } from "@vibest/core/issue/store"
import { VibestApi } from "@vibest/protocol/api"
import { pageOf, pageReply, pageRequest } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as Listing from "../listing.ts"
import * as CallerChecks from "./caller.ts"
import { Routing } from "./remote.ts"

export const IssueHandler = HttpApiBuilder.group(VibestApi, "server.issue", (handlers) =>
  Effect.gen(function* () {
    const { project: scope, projectOfItem, readProject, actor } = yield* CallerChecks.Service
    const issues = yield* IssueStore.Service
    const listing = yield* Listing.Service
    const remote = yield* Remote.Service
    const { listScope } = yield* Routing

    return handlers
      .handle("issue.create", ({ payload }) =>
        Effect.gen(function* () {
          const project = yield* scope("issue.create")

          return yield* issues.create(project.id, payload, yield* actor)
        }),
      )
      .handle("issue.update", ({ params, payload }) =>
        Effect.gen(function* () {
          const projectId = yield* projectOfItem("issue.update", issues.anywhere(params.issueId))

          return yield* issues.update(projectId, params.issueId, payload, yield* actor)
        }),
      )
      .handle("issue.list", ({ query }) =>
        Effect.gen(function* () {
          const project = yield* readProject
          const page = yield* pageRequest(query)

          const rows = yield* issues.list(project?.id, query.status, page)

          return pageReply(pageOf(rows, page.limit, (issue) => [issue.projectId, issue.number]))
        }),
      )
      .handle("issue.get", ({ params }) =>
        Effect.gen(function* () {
          const project = yield* readProject

          const issue =
            project === undefined
              ? yield* issues.anywhere(params.issueId)
              : yield* issues.get(project.id, params.issueId)

          const scope = yield* listScope(issue.projectId)

          const away = yield* remote.list(scope, { stopped: true }, undefined, issue.sessions)

          const rows = [...(yield* listing.onIssue(scope, issue.projectId, issue.sessions)), ...away.sessions]

          return { issue, sessions: Listing.mergedPage(rows, [], Math.max(rows.length, 1)).data }
        }),
      )
  }),
)
