import { InvalidRequest } from "@vibest/schema/error"
import { ServiceUnavailable } from "@vibest/schema/provider"
import { Secret } from "@vibest/schema/secret"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const nameParam = { secret: Schema.String }

const endpoints = HttpApiGroup.make("server.secret").add(
  HttpApiEndpoint.get("secret.list", "/api/secret", {
    success: Page("SecretPage", Secret.Info),
    error: [Forbidden, ServiceUnavailable],
  }).pipe(
    described("List secrets", "agent", {
      description:
        "List stored secret names, descriptions and update times, and auth/<integration> for active keys, without values.",
    }),
  ),
  HttpApiEndpoint.get("secret.get", "/api/secret/:secret", {
    params: nameParam,
    success: Secret.Info,
    error: [Forbidden, Secret.SecretNotFound, ServiceUnavailable],
  }).pipe(
    described("Get secret", "agent", {
      description:
        "Return one stored secret's name, description and update time, or auth/<integration>, without its value.",
    }),
  ),
  HttpApiEndpoint.put("secret.set", "/api/secret/:secret", {
    params: { secret: Secret.Name },
    payload: Secret.SetInput,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, ServiceUnavailable],
  }).pipe(described("Set secret", "user", { description: "Store or replace a secret value." })),
  HttpApiEndpoint.delete("secret.remove", "/api/secret/:secret", {
    params: nameParam,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, Secret.SecretNotFound, ServiceUnavailable],
  }).pipe(described("Remove secret", "user", { description: "Remove a stored secret." })),
  HttpApiEndpoint.get("secret.reveal", "/api/secret/:secret/value", {
    params: nameParam,
    success: Secret.Revealed,
    error: [Forbidden, Secret.SecretNotFound, ServiceUnavailable],
  }).pipe(
    described("Reveal secret", "user", {
      description: "Return a stored secret value or the active key of auth/<integration>; the user only.",
    }),
  ),
  HttpApiEndpoint.post("secret.readFile", "/api/secret/file/read", {
    payload: Secret.FileReadInput,
    success: Secret.FileRead,
    error: [Forbidden, InvalidRequest, ServiceUnavailable],
  }).pipe(
    described("Read a file with placeholders", "agent", {
      description:
        "Read a file with stored values replaced by <vibest-secret:NAME> and unvaulted secret-like values by <vibest-secret:UNVAULTED:sha256:HASH>.",
    }),
  ),
  HttpApiEndpoint.post("secret.writeFile", "/api/secret/file/write", {
    payload: Secret.FileWriteInput,
    success: Secret.FileWritten,
    error: [Forbidden, InvalidRequest, ServiceUnavailable],
  }).pipe(
    described("Write a file restoring placeholders", "agent", {
      description:
        "Write a file with <vibest-secret:NAME> placeholders replaced by stored values and UNVAULTED placeholders by the values the file holds.",
    }),
  ),
)

export type SecretEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const SecretGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "secret",
      description: "Stored secrets: names, get, set, remove, reveal, and files read or written with placeholders",
    }),
  )
