import { assert, describe, it } from "@effect/vitest"
import { Forward } from "@vibest/server/machine/forward"

const ID = "ses_0123456789abABCDEFGHIJ0123"

describe("forwarding routes on declared session references", () => {
  it("an encoded search query is text, even when it spells a session address", () => {
    const query = encodeURIComponent(`missingbox/${ID}`)

    assert.isUndefined(Forward.target("GET", `/api/project/current/search?query=${query}`, undefined))
  })

  it("a session path and actorSessionId route, and a machine header does not rewrite other text", () => {
    const session = Forward.target("GET", `/api/session/${encodeURIComponent(`box2/${ID}`)}`, undefined)

    const automations = Forward.target(
      "GET",
      `/api/automation?actorSessionId=${encodeURIComponent(`box2/${ID}`)}`,
      undefined,
    )

    const search = `/api/project/current/search?query=${encodeURIComponent(`box2/${ID}`)}`

    const headed = Forward.target("GET", search, "box2")

    const project = Forward.target("POST", `/api/project/${encodeURIComponent(`box2/${ID}`)}/archive`, undefined)

    const both = Forward.target("GET", `/api/session/${encodeURIComponent(`other/${ID}`)}`, "box2")

    assert.strictEqual(session?.machine, "box2")
    assert.strictEqual(session?.url, `/api/session/${encodeURIComponent(ID)}`)
    assert.strictEqual(automations?.machine, "box2")
    assert.strictEqual(automations?.url, `/api/automation?actorSessionId=${encodeURIComponent(ID)}`)
    assert.strictEqual(headed?.machine, "box2")
    assert.strictEqual(headed?.url, search)
    assert.deepStrictEqual(headed?.others, [])
    assert.isUndefined(project)
    assert.strictEqual(both?.machine, "box2")
    assert.deepStrictEqual(both?.others, ["other"])
  })
})
