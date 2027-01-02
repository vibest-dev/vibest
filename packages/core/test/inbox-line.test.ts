import { assert, describe, it } from "@effect/vitest"
import { content, headed, spillFile, spillNotice, spills } from "@vibest/core/inbox/spill"
import {
  detailOf,
  envelopeOf,
  noticeEnvelope,
  sessionEnvelope,
  splitAttachments,
  withAttachments,
} from "@vibest/core/session/replies"
import { Environment } from "@vibest/schema/environment"
import type { Actor, SessionActor } from "@vibest/schema/event"
import { SessionId } from "@vibest/schema/id"
import { formatDelivery } from "@vibest/schema/session"

const A = SessionId.make("ses_aaaaaaaaaaaa0000000000000A")

const alpha: SessionActor = {
  type: "session",
  environmentId: Environment.Id.make("11111111-1111-4111-8111-111111111111"),
  sessionId: A,
  agent: "general",
  title: "Alpha",
}

const row = (text: string, sender: Actor) => ({ id: 0, sender, text })

describe("the person's files", () => {
  it("follow the text by path, and come apart from it again", () => {
    const files = ["/p/a & b.png", "/p/c.pdf"]

    assert.strictEqual(
      withAttachments("Look\n\nat this", files),
      "Look\n\nat this\n\n<attachment>/p/a &amp; b.png</attachment>\n<attachment>/p/c.pdf</attachment>",
    )

    for (const text of ["Look\n\nat this", ""])
      assert.deepStrictEqual(splitAttachments(withAttachments(text, files), "/p"), { text, files })

    const quoted = withAttachments("Not mine:", files)
    assert.deepStrictEqual(splitAttachments(quoted, "/p/8"), { text: quoted, files: [] })
    assert.deepStrictEqual(splitAttachments(withAttachments(quoted, ["/p/8/d.png"]), "/p/8"), {
      text: quoted,
      files: ["/p/8/d.png"],
    })
  })
})

describe("delivery detail", () => {
  it("keeps the whole batch through 16 KiB and adds the waiting count only to the prompt", () => {
    const batch = ["first", "second", "x".repeat(16369)].map((text, id) => ({
      id,
      text,
      sender: alpha,
      recipient: null,
      status: "pending" as const,
      delivery: "queue" as const,
    }))

    const whole = content(batch)
    assert.strictEqual(whole.length, 16384)
    assert.isFalse(spills(batch))
    assert.isTrue(spills([...batch, { ...batch[0]!, text: "é" }]))
    assert.strictEqual(headed("plain", whole, 0), whole)
    assert.strictEqual(headed("plain", whole, 1), whole + "\n\n1 more message waits.")
    assert.strictEqual(headed("plain", whole, 3), whole + "\n\n3 more messages wait.")
  })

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

  it("a sender in another environment is named with it in the envelope and the list, never in the header", () => {
    const texts = (local: Environment.Id) => {
      const text = envelopeOf(alpha, "hello", local)
      const inbox = [{ id: 1, sender: alpha, recipient: null, text, status: "pending", delivery: "queue" }] as const

      return {
        text,
        header: formatDelivery(detailOf(inbox)),
        file: spillFile(inbox, local),
        notice: spillNotice(inbox, "/f", local),
      }
    }

    const near = texts(alpha.environmentId)
    assert.strictEqual(near.header, `Message from @General · Alpha (${A})`)
    assert.strictEqual(near.text, sessionEnvelope(A, "hello"))
    assert.include(near.file, `From session ${A} (inbox #1)`)
    assert.include(near.notice, `[session ${A}] hello`)

    const far = texts(Environment.Id.make("22222222-2222-4222-8222-222222222222"))
    assert.strictEqual(far.header, near.header)
    assert.strictEqual(far.text, sessionEnvelope(A, "hello", { environmentId: alpha.environmentId }))
    assert.include(far.file, `From session ${A} on ${alpha.environmentId} (inbox #1)`)
    assert.include(far.notice, `[session ${A} on ${alpha.environmentId}] hello`)
  })
})
