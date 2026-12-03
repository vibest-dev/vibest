import { Credential, CredentialSummary, ServiceUnavailableError } from "@vibest/schema/provider"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const credentialParam = { credentialID: Credential.ID }

export const CredentialGroup = HttpApiGroup.make("server.credential")
  .add(
    HttpApiEndpoint.get("credential.list", "/api/credential", {
      success: Schema.Struct({ data: Schema.Array(CredentialSummary) }),
      error: [Forbidden, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "credential.list",
        summary: "List credentials",
        description: "List every stored integration credential without its secret value.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("credential.activate", "/api/credential/:credentialID/activate", {
      params: credentialParam,
      success: HttpApiSchema.NoContent,
      error: [Forbidden, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "credential.activate",
        summary: "Activate credential",
        description: "Activate a stored integration credential.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("credential.remove", "/api/credential/:credentialID", {
      params: credentialParam,
      success: HttpApiSchema.NoContent,
      error: [Forbidden, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "credential.remove",
        summary: "Remove credential",
        description: "Remove a stored integration credential.",
      }),
    ),
  )
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(OpenApi.annotations({ title: "credential" }))
