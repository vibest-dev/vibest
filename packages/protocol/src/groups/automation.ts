import { Automation } from "@vibest/schema/automation"
import { ProjectNotFound } from "@vibest/schema/project"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PageQuery } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"

const idParam = { automationId: Schema.String.annotate({ description: "Automation id (aut_…)" }) }

const endpoints = HttpApiGroup.make("server.automation").add(
  HttpApiEndpoint.post("automation.create", "/api/automation", {
    headers: ProjectHeaders,
    payload: Automation.CreateInput,
    success: Automation.Info,
    error: [Forbidden, Automation.InvalidError, ProjectNotFound],
  }).pipe(described("Create a scheduled or MCP event automation", "agent")),
  HttpApiEndpoint.get("automation.list", "/api/automation", {
    headers: ProjectHeaders,
    query: {
      status: Schema.optional(Automation.Status),
      sessionId: Schema.optional(Schema.String.annotate({ description: "Only automations this session created" })),
      ...PageQuery,
    },
    success: Page("AutomationPage", Automation.Info),
    error: [Forbidden, ProjectNotFound, InvalidCursor],
  }).pipe(
    described("List automations", "agent", {
      codemode: "default",
    }),
  ),
  HttpApiEndpoint.get("automation.get", "/api/automation/:automationId", {
    params: idParam,
    success: Automation.Info,
    error: [Automation.AutomationNotFound],
  }).pipe(
    described("Get one automation by id", "agent", {
      codemode: "default",
    }),
  ),
  HttpApiEndpoint.post("automation.pause", "/api/automation/:automationId/pause", {
    params: idParam,
    success: Automation.Info,
    error: [Forbidden, Automation.AutomationNotFound],
  }).pipe(described("Pause an automation", "agent")),
  HttpApiEndpoint.post("automation.resume", "/api/automation/:automationId/resume", {
    params: idParam,
    success: Automation.Info,
    error: [Forbidden, Automation.AutomationNotFound, Automation.InvalidError],
  }).pipe(described("Resume a paused automation", "agent")),
  HttpApiEndpoint.patch("automation.update", "/api/automation/:automationId", {
    params: idParam,
    payload: Automation.UpdateInput,
    success: Automation.Info,
    error: [Forbidden, Automation.AutomationNotFound, Automation.InvalidError],
  }).pipe(
    described(
      "Change an automation in place: its schedule trigger, script or prompt, and target; only the given fields change. A new script is checked, and once it passes a paused automation resumes",
      "agent",
    ),
  ),
  HttpApiEndpoint.delete("automation.remove", "/api/automation/:automationId", {
    params: idParam,
    success: Schema.Void,
    error: [Forbidden, Automation.AutomationNotFound],
  }).pipe(described("Remove an automation", "agent")),
  HttpApiEndpoint.post("automation.tick", "/api/automation/tick", {
    success: Schema.Void,
  }).pipe(described("Trigger all due automations immediately", "agent")),
  HttpApiEndpoint.post("automation.runNow", "/api/automation/:automationId/run-now", {
    params: idParam,
    success: Automation.Info,
    error: [Automation.AutomationNotFound, Automation.InvalidError],
  }).pipe(described("Run an automation once immediately", "agent")),
)

export type AutomationEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const AutomationGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "automation" }))
