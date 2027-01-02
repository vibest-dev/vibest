import { assert, describe, it } from "@effect/vitest"
import { Effect, type Schema } from "effect"

import { vibeRequest } from "../src/typed-request.ts"
import { VIBE } from "../src/vibe-transcript.ts"
import { vibe } from "../src/vibe.ts"

const end = (event: Schema.JsonObject) => Effect.runSync(vibe.executionEnd!(event))

describe("the Mistral Vibe definition", () => {
  it("vibe's setup adds its hooks after what stands in the file, once", () => {
    const context = { userHome: "/home/u", pluginDir: "/h/.vibest/harnesses/vibe" }
    const own = '# mine\n[[hooks]]\nname = "lint"\ntype = "post_tool"\ncommand = "true"\n'
    const added = vibe.setup!.edit(own, context) as { readonly after: string }

    assert.strictEqual(vibe.setup!.file(context), "/home/u/.vibe/hooks.toml")
    assert.strictEqual(vibe.setup!.file({ ...context, configDir: "/v" }), "/v/hooks.toml")
    assert.isTrue(added.after.startsWith(own))
    assert.lengthOf(added.after.match(/^name = "vibest_/gm)!, 6)
    assert.include(added.after, 'type = "pre_tool"\ncommand = ')
    assert.include(added.after, "strict = true")
    assert.isUndefined(vibe.setup!.edit(added.after, context))
    const { after: unended } = vibe.setup!.edit('[[hooks]]\nname = "lint"', context) as { readonly after: string }
    assert.lengthOf((Bun.TOML.parse(unended) as { readonly hooks: ReadonlyArray<unknown> }).hooks, 7)
    assert.property(vibe.setup!.edit("hooks = []\n", context), "reason")
  })

  it("vibe's question keeps whether several may be chosen and whether words of one's own are an answer", () => {
    const request = vibeRequest({
      hook_event_name: "pre_tool",
      tool_name: "ui.ask_user_question",
      tool_call_id: "c1",
      parent_session_id: null,
      tool_input: {
        questions: [{ question: "Which?", options: [{ label: "A" }], multiSelect: true, hideOther: true }],
      },
    })

    assert.deepInclude(request?.asks?.type === "form" ? request.asks.form.fields[0] : {}, {
      type: "multiselect",
      custom: false,
    })
  })

  it("vibe's edit counts the lines as Vibe hands them, each with its ending", () => {
    const blocks = [{ old_lines: ["one\n"], new_lines: ["two\n", "three\n"] }]

    assert.deepStrictEqual(
      VIBE.editsOf({
        toolName: "edit",
        input: { file_path: "/a" },
        detail: { _meta: { "mistralai.vibe.sdk.search_replace": { blocks } } },
      }),
      [{ path: "/a", added: 2, removed: 1 }],
    )
  })

  it("vibe's tool guard sees every tool, under the names vibestd checks", () => {
    const call = (tool_name: string, tool_input: Schema.Json) => vibe.guardCall!({ cwd: "/w", tool_name, tool_input })

    assert.deepStrictEqual(call("file_system.bash", { timeout: 120, command: "ls" }), {
      cwd: "/w",
      tool_name: "Bash",
      tool_input: { command: "ls" },
    })
    assert.deepStrictEqual(call("file_system.edit", { file_path: "a.js", old_string: "a", new_string: "b" }), {
      cwd: "/w",
      tool_name: "Edit",
      tool_input: { path: "a.js" },
    })
    assert.deepStrictEqual(call("ui.ask_user_question", {}), {
      cwd: "/w",
      tool_name: "ui.ask_user_question",
      tool_input: {},
    })
  })

  it("vibe's turn ends with its reply, or with its own text and a usage limit", () => {
    const own = { session_id: "s1", parent_session_id: null }
    const failed = "Client error '429 Too Many Requests' for url 'http://x/v1/chat/completions'"

    assert.deepStrictEqual(end({ ...own, hook_event_name: "post_agent", response_text: "pong" }), {
      reply: "pong",
      harnessSessionId: "s1",
    })
    assert.deepStrictEqual(
      end({
        ...own,
        hook_event_name: "notification",
        notification_type: "turn_failed",
        message: `Vibe's turn failed: ${failed}`,
      }),
      { reply: "", failure: failed, limit: {}, harnessSessionId: "s1" },
    )
    assert.isUndefined(end({ ...own, parent_session_id: "s0", hook_event_name: "post_agent" }))
  })
})
