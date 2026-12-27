import { Web } from "@vibest/schema/web"
import { HttpApiEndpoint } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"

export const WebGroup = callerGroup(
  "web",
  "The browser interface vibestd serves on its TCP listener: a signed-in link to one of its pages",
  HttpApiEndpoint.post("web.open", "/api/web", {
    payload: Web.OpenInput,
    success: Web.Opened,
    error: [Forbidden],
  }).pipe(
    described("Open the web UI in a browser", "agent", {
      here: "process",
      description:
        "A one-time link to this vibestd's web UI on 127.0.0.1: opening it in a browser on this machine signs that browser in as the user and shows next",
    }),
  ),
)
