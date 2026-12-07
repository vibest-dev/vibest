import fs from "node:fs"
import path from "node:path"

import { PROTOCOL } from "@vibest/schema/version"
import { OpenApi } from "effect/http-api"

import { ACCESS } from "../src/access.ts"
import { VibestApi } from "../src/api.ts"
import { CAPABILITIES, GENERATION } from "../src/protocol.ts"
import { GENERATED_RS, renderRust } from "./gen-rust.ts"

const PACKAGE_DIR = path.join(import.meta.dirname, "..")
export const OPENAPI_JSON = path.join(PACKAGE_DIR, "openapi.json")

export { GENERATED_RS, renderRust }

const contract = () => ({
  protocol: PROTOCOL,
  generation: GENERATION,
  capabilities: CAPABILITIES,
  access: ACCESS,
  openapi: OpenApi.fromApi(VibestApi),
})

export const render = () => `${JSON.stringify(contract(), null, 2)}\n`

if (import.meta.main) {
  fs.writeFileSync(OPENAPI_JSON, render())
  fs.mkdirSync(path.dirname(GENERATED_RS), { recursive: true })
  fs.writeFileSync(GENERATED_RS, renderRust())
}
