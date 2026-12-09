import { Automation } from "@vibest/schema/automation"
import { ProjectNotFound } from "@vibest/schema/project"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { InvalidCursor, Page, PAGE_FIELDS, PageQuery } from "../page.ts"
import { ProjectHeaders } from "../protocol.ts"

const idParam = { id: Schema.String }

const AUTOMATION_ID = "Automation id (aut_...)"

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
      sessionId: Schema.optional(Schema.String),
      ...PageQuery,
    },
    success: Page("AutomationPage", Automation.Info),
    error: [Forbidden, ProjectNotFound, InvalidCursor],
  }).pipe(
    described("List automations", "agent", {
      codemode: "default",
      cli: {
        command: "automation ls",
        output: "page",
        about:
          "This project's automations, or every project's outside a project, oldest first, a page at a time: {data, cursor}; pass cursor.next as --cursor for the next page",
        fields: {
          status: "Filter by status: active, paused, or done",
          sessionId: { name: "session", help: "Filter by creating session id" },
          ...PAGE_FIELDS,
        },
      },
    }),
  ),
  HttpApiEndpoint.get("automation.get", "/api/automation/:id", {
    params: idParam,
    success: Automation.Info,
    error: [Automation.AutomationNotFound],
  }).pipe(
    described("Get one automation by id", "agent", {
      codemode: "default",
      cli: {
        command: "automation get",
        output: "object",
        preflight: true,
        about: "Show one automation as JSON",
        args: ["id"],
        fields: { id: AUTOMATION_ID },
      },
    }),
  ),
  HttpApiEndpoint.post("automation.pause", "/api/automation/:id/pause", {
    params: idParam,
    success: Automation.Info,
    error: [Forbidden, Automation.AutomationNotFound],
  }).pipe(
    described("Pause an automation", "agent", {
      cli: {
        command: "automation pause",
        output: "object",
        about: "Pause an active automation",
        args: ["id"],
        fields: { id: AUTOMATION_ID },
      },
    }),
  ),
  HttpApiEndpoint.post("automation.resume", "/api/automation/:id/resume", {
    params: idParam,
    success: Automation.Info,
    error: [Forbidden, Automation.AutomationNotFound, Automation.InvalidError],
  }).pipe(
    described("Resume a paused automation", "agent", {
      cli: {
        command: "automation resume",
        output: "object",
        about: "Resume a paused automation",
        args: ["id"],
        fields: { id: AUTOMATION_ID },
      },
    }),
  ),
  HttpApiEndpoint.patch("automation.update", "/api/automation/:id", {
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
  HttpApiEndpoint.delete("automation.remove", "/api/automation/:id", {
    params: idParam,
    success: Schema.Void,
    error: [Forbidden, Automation.AutomationNotFound],
  }).pipe(
    described("Remove an automation", "agent", {
      cli: {
        command: "automation remove",
        aliases: ["rm"],
        output: "removed",
        about: "Delete an automation",
        args: ["id"],
        fields: { id: AUTOMATION_ID },
      },
    }),
  ),
  HttpApiEndpoint.post("automation.tick", "/api/automation/tick", {
    success: Schema.Void,
  }).pipe(described("Trigger all due automations immediately", "agent")),
  HttpApiEndpoint.post("automation.runNow", "/api/automation/:id/run-now", {
    params: idParam,
    success: Automation.Info,
    error: [Automation.AutomationNotFound, Automation.InvalidError],
  }).pipe(
    described("Run an automation once immediately", "agent", {
      cli: {
        command: "automation run-now",
        output: "object",
        preflight: true,
        about: "Execute an automation immediately once",
        args: ["id"],
        fields: { id: AUTOMATION_ID },
      },
    }),
  ),
)

export type AutomationEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const AutomationGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "automation" }))
