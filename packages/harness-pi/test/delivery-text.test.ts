import { assert, describe, it } from "@effect/vitest"
import { Environment } from "@vibest/schema/environment"
import { Session } from "@vibest/schema/session"

import { deliveryText } from "../src/delivery-text.ts"

const sessionId = Session.Id.make("ses_6b8b00e4111141118111111111")
const local = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const remote = Environment.Id.make("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")

const agent = (text: string) => ({
  sender: {
    type: "session" as const,
    agent: "general",
    title: "Upgrade without stopping agents",
    sessionId,
    environmentId: local,
  },
  text,
})

describe("Pi delivery text", () => {
  it("an agent message, a notice, and a user send", () => {
    assert.strictEqual(
      deliveryText([
        agent("Progress: done\nmore"),
        { sender: { type: "vibest" }, text: "w1 exited." },
        { sender: { type: "user" }, text: "hello" },
      ]),
      [
        `Message from @General · Upgrade without stopping agents (${sessionId})`,
        "Progress: done…",
        "",
        "Message from Vibest",
        "w1 exited.",
        "",
        "Message from User",
        "hello",
      ].join("\n"),
    )
  })

  it("a plugin message names the plugin", () => {
    assert.strictEqual(
      deliveryText([
        { sender: { type: "plugin", plugin: "vibest.report-reminder" }, text: "w1 ended without a message" },
      ]),
      "Message from Vibest · vibest.report-reminder\nw1 ended without a message",
    )
  })

  it("a message from another environment shows the agent, title, session ID and first line, not the environment", () => {
    assert.strictEqual(
      deliveryText([
        {
          sender: { type: "session", agent: "general", title: "Ask me", sessionId, environmentId: remote },
          text: "report",
        },
      ]),
      `Message from @General · Ask me (${sessionId})\nreport`,
    )
  })

  it("shows only the available labels and never repeats an unlabeled sender's identity", () => {
    const sender = { type: "session" as const, sessionId, environmentId: remote }
    assert.strictEqual(
      deliveryText([
        { sender, text: "report" },
        { sender: { ...sender, agent: "general", title: "" }, text: "progress" },
        { sender: { ...sender, agent: "", title: "Ask me" }, text: "question" },
        { sender: { type: "unresolved", sessionId, environmentName: "mini" }, text: "old" },
      ]),
      [
        `Message from ${sessionId}\nreport`,
        `Message from @General (${sessionId})\nprogress`,
        `Message from Ask me (${sessionId})\nquestion`,
        `Message from ${sessionId} (unresolved)\nold`,
      ].join("\n\n"),
    )
  })

  it("trims the first line to about 120 characters", () => {
    const lines = deliveryText([agent("x".repeat(200))]).split("\n")
    assert.strictEqual([...lines[1]!].length, 120)
    assert.ok(lines[1]!.endsWith("…"))
  })
})
