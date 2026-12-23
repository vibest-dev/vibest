import fs from "node:fs"
import path from "node:path"

import { CLI_OUTPUTS } from "@vibest/schema/cli-output"
import { Schema } from "effect"
import { OpenApi } from "effect/http-api"

import { VibestApi } from "../src/api.ts"
import { GO_ERRORS, renderErrorSamples } from "./error-samples.ts"
import { GO_ENDPOINTS, GO_PROTOCOL, GO_TYPES, renderGoEndpoints, renderGoProtocol, renderGoTypes } from "./gen-go.ts"

const PACKAGE_DIR = path.join(import.meta.dirname, "..")
export const OPENAPI_JSON = path.join(PACKAGE_DIR, "openapi.json")
export const GO_OUTPUT_SCHEMAS = path.resolve(PACKAGE_DIR, "../../go/cli/testdata/output_schemas.json")

export { GO_ENDPOINTS, GO_ERRORS, GO_PROTOCOL, GO_TYPES }

export const render = () => `${JSON.stringify(OpenApi.fromApi(VibestApi), null, 2)}\n`

const cliOutputSchemas = () => {
  const documents = Object.entries(CLI_OUTPUTS).map(
    ([name, schema]) => [name, Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" })] as const,
  )

  return {
    $defs: Object.fromEntries(documents.flatMap(([, document]) => Object.entries(document.definitions))),
    outputs: Object.fromEntries(documents.map(([name, document]) => [name, document.schema])),
  }
}

export const renderGo = () => ({
  types: renderGoTypes(),
  endpoints: renderGoEndpoints(JSON.parse(render())),
  protocol: renderGoProtocol(),
  errors: renderErrorSamples(),
  outputSchemas: `${JSON.stringify(cliOutputSchemas(), null, 2)}\n`,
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
  fs.writeFileSync(GO_OUTPUT_SCHEMAS, go.outputSchemas)
}
