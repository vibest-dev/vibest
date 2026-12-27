import { Runtime } from "@vibest/schema/runtime"
import { HttpApiEndpoint } from "effect/http-api"

import { described, protocolGroup } from "../endpoint.ts"
import { Page } from "../page.ts"

export const RuntimeGroup = protocolGroup(
  "runtime",
  "Terminal runtimes (herdr, Rex) and their doctor checks",
  HttpApiEndpoint.post("experimental.runtime.doctor", "/api/experimental/runtime/doctor", {
    payload: Runtime.CheckInput,
    success: Page("RuntimeDoctorPage", Runtime.Check),
  }).pipe(described("Run runtime doctor checks", "open", { codemode: "offered" })),
)
