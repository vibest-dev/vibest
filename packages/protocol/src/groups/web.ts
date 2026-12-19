import { Web } from "@vibest/schema/web"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.web").add(
  HttpApiEndpoint.post("web.open", "/api/web", {
    payload: Web.OpenInput,
    success: Web.Opened,
  }).pipe(
    described("Open the web UI in a browser", "agent", {
      here: "process",
      description:
        "A one-time link to this vibestd's web UI on 127.0.0.1: opening it in a browser on this machine signs that browser in and shows next",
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
      description: "The browser interface vibestd serves under /web: a signed-in link to one of its pages",
    }),
  )
