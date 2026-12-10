import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { ProtocolMiddleware } from "../middleware.ts"
import { Page } from "../page.ts"
import { RuntimeDoctor } from "../schemas.ts"

const endpoints = HttpApiGroup.make("server.runtime").add(
  HttpApiEndpoint.post("runtime.doctor", "/api/runtime/doctor", {
    payload: Schema.Struct({ harnesses: Schema.Array(Schema.String) }),
    success: Page("RuntimeDoctorPage", RuntimeDoctor),
  }).pipe(described("Run runtime doctor checks", "open", { codemode: "offered" })),
)

export type RuntimeEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const RuntimeGroup = endpoints
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({ title: "runtime", description: "Terminal runtimes (herdr, Rex) and their doctor checks" }),
  )
