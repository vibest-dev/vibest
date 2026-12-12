import { Secret } from "@vibest/core/secret/secret"
import { ToolOutput } from "@vibest/core/tool-output"
import type { CallerIdentity } from "@vibest/protocol/middleware"
import { Output } from "@vibest/protocol/output"
import { MINIMAL_ANSWER, PREFER_HEADER } from "@vibest/schema/headers"
import { Spilled } from "@vibest/schema/spill"
import { Effect, Predicate, Schema } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"

const decoder = new TextDecoder()

const JSON_TYPE = /^application\/json/

const encodeSpilled = Schema.encodeSync(Spilled)

const preferences = (value: string | undefined) => (value ?? "").split(",").map((part) => part.trim())

export const largeAnswers = Effect.gen(function* () {
  const toolOutput = yield* ToolOutput.Service
  const secrets = yield* Secret.Service
  const outputs = yield* Effect.cached(Effect.sync(Output.ofApi))

  return (caller: CallerIdentity, method: string) => (response: HttpServerResponse.HttpServerResponse) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const body = response.body

      if (
        !preferences(request.headers[PREFER_HEADER]).includes(MINIMAL_ANSWER) ||
        response.status !== 200 ||
        !Predicate.isTagged(body, "Uint8Array") ||
        !JSON_TYPE.test(body.contentType)
      )
        return response

      const agent = Predicate.isTagged(caller, "Session") || Predicate.isTagged(caller, "Remote")

      const spilled = yield* toolOutput.spillAnswer({
        text: body.text ?? decoder.decode(body.body),
        label: method,
        outputType: Effect.map(outputs, (all) => all.get(method)?.type ?? "unknown"),
        redact: agent ? secrets.redactJson : undefined,
        projectId: caller.projectId,
      })

      return spilled === undefined
        ? response
        : yield* HttpServerResponse.json(encodeSpilled(spilled), { status: 200 }).pipe(Effect.orDie)
    })
})
