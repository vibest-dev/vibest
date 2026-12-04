import { Automation } from "@vibest/schema/automation"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { command } from "../cli.ts"
import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const idParam = { id: Schema.String }

const AUTOMATION_ID = "Automation id (aut_...)"

export const AutomationGroup = HttpApiGroup.make("server.automation")
  .add(
    HttpApiEndpoint.post("automation.create", "/api/automation", {
      payload: Automation.CreateInput,
      success: Automation.Info,
      error: [Forbidden, Automation.InvalidError],
    }).pipe(described("Create a scheduled or MCP event automation")),
  )
  .add(
    HttpApiEndpoint.get("automation.list", "/api/automation", {
      query: {
        status: Schema.optional(Automation.Status),
        sessionId: Schema.optional(Schema.String),
        projectId: Schema.optional(Schema.String),
      },
      success: Schema.Array(Automation.Info),
    }).pipe(
      command("List automations", {
        command: "automation ls",
        about: "List automations as JSON",
        fields: {
          status: "Filter by status: active, paused, or done",
          sessionId: { name: "session", help: "Filter by creating session id" },
          projectId: { name: "project", help: "Filter by project id" },
        },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("automation.get", "/api/automation/:id", {
      params: idParam,
      success: Automation.Info,
      error: [Automation.NotFoundError],
    }).pipe(
      command("Get one automation by id", {
        command: "automation get",
        preflight: true,
        about: "Show one automation as JSON",
        args: ["id"],
        fields: { id: AUTOMATION_ID },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("automation.pause", "/api/automation/:id/pause", {
      params: idParam,
      success: Automation.Info,
      error: [Automation.NotFoundError],
    }).pipe(
      command("Pause an automation", {
        command: "automation pause",
        about: "Pause an active automation",
        args: ["id"],
        fields: { id: AUTOMATION_ID },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("automation.resume", "/api/automation/:id/resume", {
      params: idParam,
      success: Automation.Info,
      error: [Automation.NotFoundError, Automation.InvalidError],
    }).pipe(
      command("Resume a paused automation", {
        command: "automation resume",
        about: "Resume a paused automation",
        args: ["id"],
        fields: { id: AUTOMATION_ID },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("automation.update", "/api/automation/:id", {
      params: idParam,
      payload: Automation.UpdateInput,
      success: Automation.Info,
      error: [Automation.NotFoundError, Automation.InvalidError],
    }).pipe(
      described(
        "Change an automation in place: its schedule trigger, script or prompt, and target; only the given fields change. A new script is checked, and once it passes a paused automation resumes",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.delete("automation.remove", "/api/automation/:id", {
      params: idParam,
      success: Schema.Void,
      error: [Automation.NotFoundError],
    }).pipe(
      command("Remove an automation", {
        command: "automation remove",
        aliases: ["rm"],
        output: "removed",
        about: "Delete an automation",
        args: ["id"],
        fields: { id: AUTOMATION_ID },
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("automation.tick", "/api/automation/tick", {
      success: Schema.Void,
    }).pipe(described("Trigger all due automations immediately")),
  )
  .add(
    HttpApiEndpoint.post("automation.runNow", "/api/automation/:id/run-now", {
      params: idParam,
      success: Automation.Info,
      error: [Automation.NotFoundError, Automation.InvalidError],
    }).pipe(
      command("Run an automation once immediately", {
        command: "automation run-now",
        preflight: true,
        about: "Execute an automation immediately once",
        args: ["id"],
        fields: { id: AUTOMATION_ID },
      }),
    ),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "automation" }))
