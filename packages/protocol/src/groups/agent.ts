import { Agent } from "@vibest/schema/agent"
import { MachineIncompatible, MachineUnavailable, MachineNotFound } from "@vibest/schema/machine"
import { AgentEntry, InvalidAgent } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware, UserMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.agent").add(
  HttpApiEndpoint.get("agent.list", "/api/agent", {
    success: Page("AgentPage", AgentEntry, { invalid: Schema.Array(InvalidAgent) }),
    error: [Forbidden, MachineNotFound, MachineUnavailable, MachineIncompatible],
  }).pipe(described("List agent definitions", "open", { codemode: "default" })),
  HttpApiEndpoint.get("agent.outdated", "/api/agent/outdated", {
    success: Page("OutdatedAgentPage", Agent.Outdated),
    error: [Forbidden],
  })
    .middleware(UserMiddleware)
    .middleware(CallerMiddleware)
    .pipe(described("List outdated agents", "user", { codemode: "offered" })),
  HttpApiEndpoint.post("agent.restart", "/api/agent/restart", {
    payload: Agent.RestartInput,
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
