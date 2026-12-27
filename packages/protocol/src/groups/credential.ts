import { Credential, CredentialSummary, ServiceUnavailable } from "@vibest/schema/provider"
import { HttpApiEndpoint, HttpApiSchema } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { Page } from "../page.ts"

const credentialParam = { credentialId: Credential.ID }

export const CredentialGroup = callerGroup(
  "credential",
  "Stored integration credentials: list, activate, remove",
  HttpApiEndpoint.get("credential.list", "/api/credential", {
    success: Page("CredentialPage", CredentialSummary),
    error: [Forbidden, ServiceUnavailable],
  }).pipe(
    described("List credentials", "agent", {
      description: "List every stored integration credential without its secret value.",
    }),
  ),
  HttpApiEndpoint.post("credential.activate", "/api/credential/:credentialId/activate", {
    params: credentialParam,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, ServiceUnavailable],
  }).pipe(described("Activate credential", "agent", { description: "Activate a stored integration credential." })),
  HttpApiEndpoint.delete("credential.remove", "/api/credential/:credentialId", {
    params: credentialParam,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, ServiceUnavailable],
  }).pipe(described("Remove credential", "agent", { description: "Remove a stored integration credential." })),
)
