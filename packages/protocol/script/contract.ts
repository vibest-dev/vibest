import fs from "node:fs"
import path from "node:path"

import { PROTOCOL } from "@vibest/schema/version"
import { OpenApi } from "effect/http-api"

import { ACCESS } from "../src/access.ts"
import { VibestApi } from "../src/api.ts"
import { CAPABILITIES } from "../src/protocol.ts"
import { GO_ENDPOINTS, GO_TYPES, renderGoEndpoints, renderGoTypes } from "./gen-go.ts"
import { GENERATED_RS, renderRust } from "./gen-rust.ts"

const PACKAGE_DIR = path.join(import.meta.dirname, "..")
export const OPENAPI_JSON = path.join(PACKAGE_DIR, "openapi.json")

export { GENERATED_RS, GO_ENDPOINTS, GO_TYPES, renderRust }

const contract = () => ({
  protocol: PROTOCOL,
  capabilities: CAPABILITIES,
  access: ACCESS,
  openapi: OpenApi.fromApi(VibestApi),
})

export const render = () => `${JSON.stringify(contract(), null, 2)}\n`

export const renderGo = () => ({
  types: renderGoTypes(),
  endpoints: renderGoEndpoints(JSON.parse(render())),
})

if (import.meta.main) {
  fs.writeFileSync(OPENAPI_JSON, render())
  fs.mkdirSync(path.dirname(GENERATED_RS), { recursive: true })
  fs.writeFileSync(GENERATED_RS, renderRust())
  const go = renderGo()
  fs.mkdirSync(path.dirname(GO_TYPES), { recursive: true })
  fs.writeFileSync(GO_TYPES, go.types)
  fs.writeFileSync(GO_ENDPOINTS, go.endpoints)
}
