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

  it("matches names exactly as the runtime looks them up, and checks a call with no argument, a spread, a computed key or an optional chain", () => {
    const code = [
      'await tools.vibest["session.list"]()',
      "await tools.vibest.session_get()",
      "await tools.vibest.session_get({ ...opts, removed: true })",
      'await tools.vibest.session_get({ [field]: "a", removed: true })',
      "await (tools.vibest?.session_get)({ tail: 1 })",
    ].join("\n")

    assert.deepStrictEqual(checkToolCalls(code, tools, ["vibest"]), [
      "line 1: tools.vibest.session.list does not exist; it has session_get, session_list",
      'line 2: tools.vibest.session_get needs the argument "id"',
      'line 3: tools.vibest.session_get has no argument "removed"; it takes id, tail',
      'line 4: tools.vibest.session_get has no argument "removed"; it takes id, tail',
      'line 5: tools.vibest.session_get needs the argument "id"',
    ])
  })

  it("leaves servers it was not asked to check, arguments it cannot see, and references it does not call", () => {
    const code = [
      "const args = { limit: 1 }",
      "await tools.github.list_issues({})",
      "await tools.vibest.session_get(args)",
      "const get = tools.vibest.session_get",
    ].join("\n")

    assert.deepStrictEqual(checkToolCalls(code, tools, ["vibest"]), [])
  })

  it("does not check a script that binds its own tools", () => {
    const code =
      "const counts = [{ vibest: { count: 3 } }].map((tools) => tools.vibest.count)\nreturn { state: counts[0] }"

    assert.deepStrictEqual(checkToolCalls(code, tools, ["vibest"]), [])
  })

  it("reports a syntax error with the source line it is on", () => {
    const [problem] = checkToolCalls("const a = 1\nreturn (", tools, ["vibest"])

    assert.include(problem, "SyntaxError: Unexpected end of input.")
    assert.include(problem, "> 2 | return (")
  })
})
