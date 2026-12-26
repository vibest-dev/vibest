import { Command } from "@vibest/schema/command"
import { EnvironmentIncompatible, EnvironmentUnavailable, EnvironmentNotFound } from "@vibest/schema/environment"
import { SessionPrefix } from "@vibest/schema/id"
import { SessionNotFound } from "@vibest/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { SESSION_ID_HELP } from "../cli.ts"
import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.command").add(
  HttpApiEndpoint.get("experimental.command.list", "/api/experimental/command", {
    query: Schema.Struct({
      sessionId: Schema.String.check(Schema.isPattern(SessionPrefix)).annotate({ description: SESSION_ID_HELP }),
    }),
    success: Page("SessionCommandPage", Command.Info),
    error: [Forbidden, SessionNotFound, EnvironmentNotFound, EnvironmentUnavailable, EnvironmentIncompatible],
  }).pipe(
    described("List the commands and skills of a session's harness", "user", {
      description:
        "Those the running harness reports; none while it does not run. command.updated on event.subscribe says when to read again.",
    }),
  ),
)

export type CommandEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const CommandGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "command",
      description: "The commands and skills a session's harness offers",
    }),
  )
