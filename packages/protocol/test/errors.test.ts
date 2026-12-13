import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { Rendered, renderError } from "@vibest/schema/guided-error"
import { Schema, SchemaAST } from "effect"
import { HttpApi } from "effect/http-api"

import { GO_ERRORS } from "../script/error-samples.ts"
import { STABLE_CALLS } from "../src/access.ts"
import { VibestApi } from "../src/api.ts"
import { Unauthorized } from "../src/errors.ts"

const GUIDANCE = ["_tag", "message", "action", "actionBy"]

const fieldsOf = (ast: SchemaAST.AST): ReadonlyArray<string> => {
  const encoded = SchemaAST.toEncoded(ast)

  return SchemaAST.isObjects(encoded) ? encoded.propertySignatures.map((p) => String(p.name)) : []
}

describe("errors", () => {
  it("every error an endpoint can answer says what is wrong, the next step and who takes it, and every endpoint but the frozen stable calls declares the boundary errors", () => {
    const missing: Array<string> = []

    HttpApi.reflect(VibestApi, {
      onGroup: () => undefined,
      onEndpoint: ({ endpoint, errors }) => {
        const tags = new Set<string>()

        for (const [status, schemas] of errors)
          for (const schema of schemas) {
            const fields = fieldsOf(schema.ast)
            const tag = String(SchemaAST.resolveIdentifier(schema.ast) ?? status)

            tags.add(tag)

            for (const field of GUIDANCE)
              if (!fields.includes(field)) missing.push(`${endpoint.identifier} ${status} ${tag} has no ${field}`)
          }

        const boundary = STABLE_CALLS.has(endpoint.identifier) ? ["InvalidRequestError"] : ["InvalidRequest", "Unknown"]

        for (const tag of boundary) if (!tags.has(tag)) missing.push(`${endpoint.identifier} does not declare ${tag}`)
      },
    })

    assert.deepStrictEqual(missing, [])
  })

  it("Unauthorized names the daemon file and bearer header, not a vibest-token or a credential", () => {
    const error = new Unauthorized({ message: "invalid bearer token" })

    assert.notInclude(error.action, "vibest-token")
    assert.match(error.action, /http\.token/)
    assert.match(error.action, /vibestd\.json/)
    assert.match(error.action, /authorization Bearer/)
    assert.notMatch(error.action, /[a-f0-9]{16,}/)
  })

  it("vibestd's own failures print the same two lines as the Go CLI: Tag: message, then Next or Next (the user)", () => {
    for (const line of fs.readFileSync(GO_ERRORS, "utf8").trim().split("\n")) {
      const body = Schema.decodeUnknownSync(Rendered)(JSON.parse(line).body)
      const next = body.actionBy === "user" ? "Next (the user)" : "Next"

      assert.strictEqual(renderError(body), `${body._tag}: ${body.message}\n${next}: ${body.action}`)
    }
  })
})
