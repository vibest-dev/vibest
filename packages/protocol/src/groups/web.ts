import { Web } from "@vibest/schema/web"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.web").add(
  HttpApiEndpoint.post("web.open", "/api/web", {
    payload: Web.OpenInput,
    success: Web.Opened,
    error: [Forbidden],
  }).pipe(
    described("Open the web UI in a browser", "user", {
      here: "process",
      description:
        "A one-time link to this vibestd's web UI on 127.0.0.1: opening it in a browser on this machine signs that browser in as the user and shows next. Only the user's own callers (the CLI outside a session, herdr-app) may ask; an agent that wants the person to look at something opens an attention item",
    }),
  ),
)

export type WebEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const WebGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "web",
      description: "The browser interface vibestd serves on its TCP listener: a signed-in link to one of its pages",
    }),
  )
