import { MachineIncompatible, MachineUnavailable, MachineNotFound } from "@vibest/schema/machine"
import { AgentEntry, InvalidAgent } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { Page, PageCursor } from "../page.ts"

const endpoints = HttpApiGroup.make("server.agent").add(
  HttpApiEndpoint.get("agent.list", "/api/agent", {
    success: Schema.Struct({
      data: Schema.Array(AgentEntry),
      cursor: PageCursor,
      invalid: Schema.Array(InvalidAgent),
    }).annotate({ identifier: "AgentPage" }),
    error: [Forbidden, MachineNotFound, MachineUnavailable, MachineIncompatible],
  }).pipe(described("List agent definitions", ["open", "remote"], { codemode: "default" })),
  HttpApiEndpoint.get("agent.outdated", "/api/agent/outdated", {
    success: Page(
      "OutdatedAgentPage",
      Schema.Struct({
        sessionId: Schema.String,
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
      sessionIds: Schema.Array(Schema.String),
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

export const AgentGroup = endpoints.middleware(ProtocolMiddleware).annotateMerge(
  OpenApi.annotations({
    title: "agent",
    description: "Agent definitions, and agents whose definition changed since they started",
  }),
)
