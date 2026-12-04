import { Automation } from "@vibest/schema/automation"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const idParam = { id: Schema.String }

const endpoints = HttpApiGroup.make("server.automation").add(
  HttpApiEndpoint.post("automation.create", "/api/automation", {
    payload: Automation.CreateInput,
    success: Automation.Info,
    error: [Forbidden, Automation.InvalidError],
  }).pipe(described("Create a scheduled or MCP event automation", "agent")),
  HttpApiEndpoint.get("automation.list", "/api/automation", {
    query: {
      projectId: Schema.optional(Schema.String),
      sessionId: Schema.optional(Schema.String),
      status: Schema.optional(Automation.Status),
    },
    success: Schema.Array(Automation.Info),
  }).pipe(described("List automations", "agent", { codemode: "default" })),
  HttpApiEndpoint.get("automation.get", "/api/automation/:id", {
    params: idParam,
    success: Automation.Info,
    error: [Automation.NotFoundError],
  }).pipe(described("Get one automation by id", "agent", { codemode: "default" })),
  HttpApiEndpoint.post("automation.pause", "/api/automation/:id/pause", {
    params: idParam,
    success: Automation.Info,
    error: [Automation.NotFoundError],
  }).pipe(described("Pause an automation", "agent")),
  HttpApiEndpoint.post("automation.resume", "/api/automation/:id/resume", {
    params: idParam,
    success: Automation.Info,
    error: [Automation.NotFoundError, Automation.InvalidError],
  }).pipe(described("Resume a paused automation", "agent")),
  HttpApiEndpoint.patch("automation.update", "/api/automation/:id", {
    params: idParam,
    payload: Automation.UpdateInput,
    success: Automation.Info,
    error: [Automation.NotFoundError, Automation.InvalidError],
  }).pipe(
    described(
      "Change an automation in place: its schedule trigger, script or prompt, and target; only the given fields change. A new script is checked, and once it passes a paused automation resumes",
      "agent",
    ),
  ),
  HttpApiEndpoint.delete("automation.remove", "/api/automation/:id", {
    params: idParam,
    success: Schema.Void,
    error: [Automation.NotFoundError],
  }).pipe(described("Remove an automation", "agent")),
  HttpApiEndpoint.post("automation.tick", "/api/automation/tick", {
    success: Schema.Void,
  }).pipe(described("Trigger all due automations immediately", "agent")),
  HttpApiEndpoint.post("automation.runNow", "/api/automation/:id/run-now", {
    params: idParam,
    success: Automation.Info,
    error: [Automation.NotFoundError, Automation.InvalidError],
  }).pipe(described("Run an automation once immediately", "agent")),
)

export type AutomationEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const AutomationGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "automation" }))
