import { InvalidRequestError } from "@vibest/schema/error"
import { ServiceUnavailableError } from "@vibest/schema/provider"
import { Info, Name, SecretNotFound } from "@vibest/schema/secret"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const nameParam = { secret: Schema.String }

const SECRET_HELP = "Secret name (lowercase letters, digits and -; auth/<integration> for an integration key)"

const endpoints = HttpApiGroup.make("server.secret").add(
  HttpApiEndpoint.get("secret.list", "/api/secret", {
    success: Page("SecretPage", Info),
    error: [Forbidden, ServiceUnavailableError],
  }).pipe(
    described("List secrets", "agent", {
      description:
        "List stored secret names, descriptions and update times, and auth/<integration> for active keys, without values.",
      cli: {
        output: "page",
        about: "Stored secrets' names, descriptions and update times, never their values, a page: {data, cursor}",
      },
    }),
  ),
  HttpApiEndpoint.put("secret.set", "/api/secret/:secret", {
    params: { secret: Name },
    payload: Schema.Struct({ value: Schema.String, description: Schema.optional(Schema.String) }),
    success: HttpApiSchema.NoContent,
    error: [Forbidden, ServiceUnavailableError],
  }).pipe(described("Set secret", "user", { description: "Store or replace a secret value." })),
  HttpApiEndpoint.delete("secret.remove", "/api/secret/:secret", {
    params: nameParam,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, SecretNotFound, ServiceUnavailableError],
  }).pipe(described("Remove secret", "user", { description: "Remove a stored secret." })),
  HttpApiEndpoint.get("secret.reveal", "/api/secret/:secret/value", {
    params: nameParam,
    success: Schema.Struct({ value: Schema.String }),
    error: [Forbidden, SecretNotFound, ServiceUnavailableError],
  }).pipe(
    described("Reveal secret", "user", {
      description: "Return a stored secret value or the active key of auth/<integration>; the user only.",
      cli: {
        output: "object",
        about: "A stored secret's value, as {value}. Only the user runs this",
        args: ["secret"],
        fields: { secret: SECRET_HELP },
      },
    }),
  ),
  HttpApiEndpoint.post("secret.read", "/api/secret/read", {
    payload: Schema.Struct({ path: Schema.String }),
    success: Schema.Struct({ content: Schema.String }),
    error: [Forbidden, InvalidRequestError, ServiceUnavailableError],
  }).pipe(
    described("Read a file with placeholders", "agent", {
      description:
        "Read a file with stored values replaced by <vibest-secret:NAME> and unvaulted secret-like values by <vibest-secret:UNVAULTED:sha256:HASH>.",
    }),
  ),
  HttpApiEndpoint.post("secret.write", "/api/secret/write", {
    payload: Schema.Struct({ path: Schema.String, content: Schema.String }),
    success: Schema.Struct({ restored: Schema.Number }),
    error: [Forbidden, InvalidRequestError, ServiceUnavailableError],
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
  .annotateMerge(OpenApi.annotations({ title: "secret" }))
