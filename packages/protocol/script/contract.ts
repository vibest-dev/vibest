import fs from "node:fs"
import path from "node:path"

import { OpenApi } from "effect/http-api"

import { VibestApi } from "../src/api.ts"
import { GO_ERRORS, renderErrorSamples } from "./error-samples.ts"
import { GO_ENDPOINTS, GO_PROTOCOL, GO_TYPES, renderGoEndpoints, renderGoProtocol, renderGoTypes } from "./gen-go.ts"

const PACKAGE_DIR = path.join(import.meta.dirname, "..")
export const OPENAPI_JSON = path.join(PACKAGE_DIR, "openapi.json")

export { GO_ENDPOINTS, GO_ERRORS, GO_PROTOCOL, GO_TYPES }

export const render = () => `${JSON.stringify(OpenApi.fromApi(VibestApi), null, 2)}\n`

export const renderGo = () => ({
  types: renderGoTypes(),
  endpoints: renderGoEndpoints(JSON.parse(render())),
  protocol: renderGoProtocol(),
  errors: renderErrorSamples(),
})

if (import.meta.main) {
  fs.writeFileSync(OPENAPI_JSON, render())
  const go = renderGo()
  fs.mkdirSync(path.dirname(GO_TYPES), { recursive: true })
  fs.writeFileSync(GO_TYPES, go.types)
  fs.writeFileSync(GO_ENDPOINTS, go.endpoints)
  fs.writeFileSync(GO_PROTOCOL, go.protocol)
  fs.mkdirSync(path.dirname(GO_ERRORS), { recursive: true })
  fs.writeFileSync(GO_ERRORS, go.errors)
}
