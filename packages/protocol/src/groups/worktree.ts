import { MachineName } from "@vibest/schema/id"
import { MachineIncompatible, MachineUnavailable, UnknownMachine } from "@vibest/schema/machine"
import { NoSuchProject } from "@vibest/schema/project"
import { WorktreeList } from "@vibest/schema/worktree"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { ProtocolMiddleware } from "../middleware.ts"
import { ProjectHeaders } from "../protocol.ts"

const endpoints = HttpApiGroup.make("server.worktree").add(
  HttpApiEndpoint.get("worktree.list", "/api/worktree", {
    headers: ProjectHeaders,
    query: Schema.Struct({ machine: Schema.optional(MachineName) }),
    success: WorktreeList,
    error: [Forbidden, NoSuchProject, UnknownMachine, MachineUnavailable, MachineIncompatible],
  }).pipe(described("List worktrees", ["open", "remote"], { codemode: "offered" })),
)

export type WorktreeEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const WorktreeGroup = endpoints
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "worktree" }))
