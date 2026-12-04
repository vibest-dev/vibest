import { assert, describe, it } from "@effect/vitest"
import { checkToolCalls } from "@vibest/codemode/check"

const tools = [
  {
    server: "vibest",
    name: "session_get",
    inputSchema: { type: "object", properties: { id: { type: "string" }, tail: { type: "number" } }, required: ["id"] },
  },
  { server: "vibest", name: "session_list", inputSchema: { type: "object", properties: {} } },
]

describe("checkToolCalls", () => {
  it("accepts calls the declarations offer, in dot and bracket form", () => {
    const code = 'await tools.vibest.session_get({ id: "a" })\nawait tools["vibest"]["session_list"]()'

    assert.deepStrictEqual(checkToolCalls(code, tools, ["vibest"]), [])
  })

  it("reports a missing tool, an unknown argument and a missing required one, with their lines", () => {
    const code = [
      "const gone = await tools.vibest.generate_decisions({})",
      'const extra = await tools.vibest.session_get({ id: "a", limit: 3 })',
      "const none = await tools.vibest.session_get({ tail: 1 })",
    ].join("\n")

    assert.deepStrictEqual(checkToolCalls(code, tools, ["vibest"]), [
      "line 1: tools.vibest.generate_decisions does not exist; it has session_get, session_list",
      'line 2: tools.vibest.session_get has no argument "limit"; it takes id, tail',
      'line 3: tools.vibest.session_get needs the argument "id"',
    ])
  })

  it("leaves servers it was not asked to check and arguments it cannot see", () => {
    const code = "const args = { limit: 1 }\nawait tools.github.list_issues({})\nawait tools.vibest.session_get(args)"

    assert.deepStrictEqual(checkToolCalls(code, tools, ["vibest"]), [])
  })

  it("reports a syntax error", () => {
    assert.strictEqual(checkToolCalls("return (", tools, ["vibest"]).length, 1)
  })
})
