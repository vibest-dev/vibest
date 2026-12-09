import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { OPENAPI_JSON } from "@vibest/protocol/script/contract"

import {
  HEADERS,
  harnessHeaderValue,
  parseItem,
  productVersion,
  RETIRED_HEADERS,
  sessionHeaderValue,
  viaOrigin,
} from "../src/headers.ts"

type Fixtures = {
  readonly session: ReadonlyArray<{ readonly sessionId: string; readonly process?: string; readonly wire: string }>
  readonly harness: ReadonlyArray<{ readonly harness: string; readonly session?: string; readonly wire: string }>
  readonly invalid: ReadonlyArray<string>
}

const fixtures: Fixtures = JSON.parse(fs.readFileSync(new URL("../fixtures/headers.json", import.meta.url), "utf8"))

const STANDARD = new Set(["authorization", "user-agent", "via"])
const NAME = /^vibest-[a-z]+(-[a-z]+)*$/

describe("request headers", () => {
  it("every header is declared once, as vibest-<words> or a standard header with its RFC meaning, never retired", () => {
    const names = HEADERS.map((header) => header.name)

    assert.strictEqual(new Set(names).size, names.length)

    for (const name of names) {
      assert.isTrue(STANDARD.has(name) || NAME.test(name), `${name} is not vibest-<words> or a standard header`)
      assert.isFalse(RETIRED_HEADERS.includes(name), `${name} is retired`)
    }
  })

  it("the contract names only declared headers and no retired one", () => {
    const contract = fs.readFileSync(OPENAPI_JSON, "utf8")
    const declared = new Set(HEADERS.map((header) => header.name))
    const named = [...contract.matchAll(/"in": "header",\s*"name": "([^"]+)"|"name": "([^"]+)",\s*"in": "header"/g)]

    for (const match of named) {
      const name = (match[1] ?? match[2])!.toLowerCase()

      assert.isTrue(declared.has(name), `${name} is not declared in headers.ts`)
    }

    for (const retired of RETIRED_HEADERS) assert.notInclude(contract, `"${retired}"`)
  })

  it("writes and reads the session and harness items of the shared fixtures", () => {
    for (const { sessionId, process, wire } of fixtures.session) {
      assert.strictEqual(sessionHeaderValue(sessionId, process), wire)
      const item = parseItem(wire)!

      assert.strictEqual(item.value, sessionId)
      assert.strictEqual(item.params.process, process === undefined ? undefined : Number(process))
    }

    for (const { harness, session, wire } of fixtures.harness) {
      assert.strictEqual(harnessHeaderValue(harness, session), wire)
      const item = parseItem(wire)!

      assert.strictEqual(item.value, harness)
      assert.strictEqual(item.params.session, session)
    }
  })

  it("refuses a malformed structured value", () => {
    for (const wire of fixtures.invalid) assert.isUndefined(parseItem(wire), wire)
  })

  it("reads the integration version from user-agent and the origin machine from via", () => {
    assert.strictEqual(productVersion("vibest-claude/0.0.2 vibest/0.4.0", "vibest-claude"), "0.0.2")
    assert.isUndefined(productVersion("vibest/0.4.0", "vibest-claude"))
    assert.strictEqual(viaOrigin("1.1 mac_mini, 1.1 studio"), "mac_mini")
    assert.isUndefined(viaOrigin("1.1"))
  })
})
