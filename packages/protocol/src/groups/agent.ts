import { Agent } from "@vibest/schema/agent"
import { EnvironmentIncompatible, EnvironmentUnavailable, EnvironmentNotFound } from "@vibest/schema/environment"
import { AgentEntry, InvalidAgent } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"
import { BooleanFromQuery } from "../schemas.ts"

const endpoints = HttpApiGroup.make("server.agent").add(
  HttpApiEndpoint.get("agent.list", "/api/agent", {
    success: Page("AgentPage", AgentEntry, { invalid: Schema.Array(InvalidAgent) }),
    error: [Forbidden, EnvironmentNotFound, EnvironmentUnavailable, EnvironmentIncompatible],
  }).pipe(described("List agent definitions", "open", { codemode: "default" })),
  HttpApiEndpoint.get("experimental.agent.outdated", "/api/experimental/agent/outdated", {
    query: Schema.Struct({
      current: Schema.optional(BooleanFromQuery).annotateKey({
        description: "Also list agents on the current integration and those whose harness has no integration",
      }),
    }),
    success: Page("OutdatedAgentPage", Agent.Outdated),
    error: [Forbidden],
  })
    .middleware(CallerMiddleware)
    .pipe(described("List outdated agents", "agent", { codemode: "offered" })),
  HttpApiEndpoint.post("experimental.agent.restart", "/api/experimental/agent/restart", {
    payload: Agent.RestartInput,
    success: HttpApiSchema.NoContent,
    error: [Forbidden],
  })
    .middleware(CallerMiddleware)
    .pipe(described("Restart outdated agents", "agent", { here: "process" })),
)

export type AgentEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const AgentGroup = endpoints.middleware(ProtocolMiddleware).annotateMerge(
  OpenApi.annotations({
    title: "agent",
    description: "Agent definitions, and agents whose definition changed since they started",
  }),
)
