import {
  Environment,
  EnvironmentAlreadyAdded,
  EnvironmentFailed,
  EnvironmentIncompatible,
  EnvironmentLoad,
  EnvironmentUnavailable,
  EnvironmentNotFound,
} from "@vibest/schema/environment"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.environment").add(
  HttpApiEndpoint.get("environment.list", "/api/environment", {
    success: Page("EnvironmentPage", Environment.Info, { environmentId: Environment.Id }),
    error: [Forbidden],
  }).pipe(
    described("List environments", "open", {
      codemode: "offered",
      description: "environmentId identifies the serving environment. The data array lists only its peers.",
    }),
  ),
  HttpApiEndpoint.post("environment.add", "/api/environment", {
    payload: Environment.AddInput,
    success: Environment.Added,
    error: [Forbidden, EnvironmentFailed, EnvironmentUnavailable, EnvironmentIncompatible, EnvironmentAlreadyAdded],
  }).pipe(described("Add environment", "agent", { here: "link" })),
  HttpApiEndpoint.get("experimental.environment.load", "/api/experimental/environment/load", {
    success: EnvironmentLoad,
    error: [Forbidden, EnvironmentNotFound, EnvironmentUnavailable, EnvironmentIncompatible],
  }).pipe(described("Read environment load", "open", { codemode: "offered" })),
  HttpApiEndpoint.post("environment.connect", "/api/environment/:environmentId/connect", {
    params: Schema.Struct({ environmentId: Environment.Id }),
    success: Environment.Info,
    error: [Forbidden, EnvironmentNotFound],
  }).pipe(described("Connect to an environment now", "agent", { here: "link" })),
  HttpApiEndpoint.delete("environment.remove", "/api/environment/:environmentId", {
    params: Schema.Struct({ environmentId: Environment.Id }),
    success: Environment.Removed,
    error: [Forbidden, EnvironmentNotFound],
  }).pipe(described("Remove environment", "agent", { here: "link" })),
)

export type EnvironmentEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const EnvironmentGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "environment",
      description: "Other environments this vibestd reaches over ssh: list, add, load, connect, remove",
    }),
  )
