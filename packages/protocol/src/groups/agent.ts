import { MachineName } from "@vibest/schema/id"
import { MachineIncompatible, MachineUnavailable, UnknownMachine } from "@vibest/schema/machine"
import { AgentListing } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { ProjectHeaders } from "../protocol.ts"

const endpoints = HttpApiGroup.make("server.agent").add(
  HttpApiEndpoint.get("agent.list", "/api/agent", {
    headers: ProjectHeaders,
    query: Schema.Struct({ machine: Schema.optional(MachineName) }),
    success: AgentListing,
    error: [Forbidden, UnknownMachine, MachineUnavailable, MachineIncompatible],
  }).pipe(described("List agent definitions", ["open", "remote"], { codemode: "default" })),
  HttpApiEndpoint.get("agent.outdated", "/api/agent/outdated", {
    success: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        agent: Schema.String,
        harness: Schema.String,
        integration: Schema.NullOr(Schema.String),
        working: Schema.Boolean,
        blocked: Schema.NullOr(Schema.String),
      }),
    ),
    error: [Forbidden],
  })
    .middleware(UserMiddleware)
    .middleware(CallerMiddleware)
    .pipe(described("List outdated agents", "user", { codemode: "offered" })),
  HttpApiEndpoint.post("agent.restart", "/api/agent/restart", {
    payload: Schema.Struct({
      ids: Schema.Array(Schema.String),
      after: Schema.optional(Schema.Number),
    }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden],
  })
    .middleware(UserMiddleware)
    .middleware(CallerMiddleware)
    .pipe(described("Restart outdated agents", "user")),
)

export type AgentEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const AgentGroup = endpoints
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "agent" }))
