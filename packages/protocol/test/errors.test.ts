import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { Rendered, renderError } from "@vibest/schema/guided-error"
import { Schema, SchemaAST } from "effect"
import { HttpApi } from "effect/http-api"

import { GO_ERRORS } from "../script/error-samples.ts"
import { STABLE_CALLS } from "../src/access.ts"
import { VibestApi } from "../src/api.ts"
import { ProtocolRejected, Unauthorized } from "../src/errors.ts"
import { protocolMismatch } from "../src/protocol.ts"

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

  it("an older agent is told to restart the agents, a newer caller and another generation to upgrade", () => {
    const rejected = (caller: number, generation?: number) => {
      const error = new ProtocolRejected({
        ...protocolMismatch(caller, 60, "9.9.9", "9.9.8"),
        method: "session.list",
        callerProtocol: String(caller),
        ...(generation !== undefined && { generation }),
      })

      return [error.message, error.action]
    }

    const restart =
      "Run `vibest server restart --agents` in a new terminal, which restarts vibestd and the agents on one version; session.list was not run."

    const upgrade =
      "Run `vibest upgrade`, which restarts vibestd and the agents on one version; session.list was not run."

    assert.deepStrictEqual(rejected(59), [
      "this agent runs vibest 9.9.8 (protocol 59), vibestd runs 9.9.9 (protocol 60); run vibest server restart --agents in a new terminal to restart the agents on it",
      restart,
    ])
    assert.deepStrictEqual(rejected(61), ["vibestd is older (9.9.9); run vibest upgrade", upgrade])
    assert.strictEqual(rejected(59, 41)[1], upgrade)
  })

  it("Unauthorized names the daemon file and bearer header, not a vibest-token or a credential", () => {
    const error = new Unauthorized({ message: "invalid bearer token" })

    assert.notInclude(error.action, "vibest-token")
    assert.match(error.action, /http\.token/)
    assert.match(error.action, /vibestd\.json/)
    assert.match(error.action, /authorization Bearer/)
    assert.notMatch(error.action, /[a-f0-9]{16,}/)
  })

  it("vibestd's own failures print the same lines as the Go CLI: Tag: message, then Next or Next (the user) when non-empty", () => {
    for (const line of fs.readFileSync(GO_ERRORS, "utf8").trim().split("\n")) {
      const body = Schema.decodeUnknownSync(Rendered)(JSON.parse(line).body)
      const next = body.actionBy === "user" ? "Next (the user)" : "Next"

      const want =
        body.action === "" ? `${body._tag}: ${body.message}` : `${body._tag}: ${body.message}\n${next}: ${body.action}`

      assert.strictEqual(renderError(body), want)
    }
  })
})
