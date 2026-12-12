import { Runtime } from "@vibest/schema/runtime"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"

const endpoints = HttpApiGroup.make("server.runtime").add(
  HttpApiEndpoint.post("experimental.runtime.doctor", "/api/experimental/runtime/doctor", {
    payload: Runtime.CheckInput,
    success: Page("RuntimeDoctorPage", Runtime.Check),
  }).pipe(described("Run runtime doctor checks", "open", { codemode: "offered" })),
)

export type RuntimeEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const RuntimeGroup = endpoints
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({ title: "runtime", description: "Terminal runtimes (herdr, Rex) and their doctor checks" }),
  )
