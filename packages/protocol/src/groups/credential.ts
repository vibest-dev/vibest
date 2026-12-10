import { Credential, CredentialSummary, ServiceUnavailableError } from "@vibest/schema/provider"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const credentialParam = { credentialId: Credential.ID }

const endpoints = HttpApiGroup.make("server.credential").add(
  HttpApiEndpoint.get("credential.list", "/api/credential", {
    success: Page("CredentialPage", CredentialSummary),
    error: [Forbidden, ServiceUnavailableError],
  }).pipe(
    described("List credentials", "agent", {
      description: "List every stored integration credential without its secret value.",
    }),
  ),
  HttpApiEndpoint.post("credential.activate", "/api/credential/:credentialId/activate", {
    params: credentialParam,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, ServiceUnavailableError],
  }).pipe(described("Activate credential", "user", { description: "Activate a stored integration credential." })),
  HttpApiEndpoint.delete("credential.remove", "/api/credential/:credentialId", {
    params: credentialParam,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, ServiceUnavailableError],
  }).pipe(described("Remove credential", "user", { description: "Remove a stored integration credential." })),
)

export type CredentialEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const CredentialGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({ title: "credential", description: "Stored integration credentials: list, activate, remove" }),
  )
