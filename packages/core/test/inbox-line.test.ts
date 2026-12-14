import { assert, describe, it } from "@effect/vitest"
import { detailOf, noticeEnvelope, sessionEnvelope } from "@vibest/core/session/replies"
import { Environment } from "@vibest/schema/environment"
import type { Actor } from "@vibest/schema/event"
import { SessionId } from "@vibest/schema/id"

const A = SessionId.make("ses_aaaaaaaaaaaa0000000000000A")

const alpha: Actor = {
  type: "session",
  environmentId: Environment.Id.make("11111111-1111-4111-8111-111111111111"),
  sessionId: A,
  agent: "general",
  title: "Alpha",
}

const row = (text: string, sender: Actor) => ({ sender, text })

describe("delivery detail", () => {
  it("an agent message keeps the sender and the unwrapped text", () => {
    assert.deepStrictEqual(detailOf([row(sessionEnvelope(A, "hello\nrest"), alpha)]), [
      { sender: alpha, text: "hello\nrest" },
    ])
  })

  it("attachments stay outside the message text", () => {
    assert.deepStrictEqual(
      detailOf([
        row(
          sessionEnvelope(A, "read it", { environmentId: alpha.environmentId, attachments: ["/p/a.md", "/p/x&y.md"] }),
          alpha,
        ),
      ]),
      [{ sender: alpha, text: "read it" }],
    )
  })

  it("a notice is from vibest; a send with no session is from the user and stays as typed", () => {
    const pasted = sessionEnvelope(A, "an example")

    assert.deepStrictEqual(
      detailOf([row(noticeEnvelope("gone\nmore"), { type: "vibest" }), row(pasted, { type: "user" })]),
      [
        { sender: { type: "vibest" }, text: "gone\nmore" },
        { sender: { type: "user" }, text: pasted },
      ],
    )
  })

  it("a plugin message names the plugin and is unwrapped", () => {
    assert.deepStrictEqual(detailOf([row(noticeEnvelope("nothing sent"), { type: "plugin", plugin: "reminder" })]), [
      { sender: { type: "plugin", plugin: "reminder" }, text: "nothing sent" },
    ])
  })
})
