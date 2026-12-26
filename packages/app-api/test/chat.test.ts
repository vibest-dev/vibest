import { Transcript } from "@vibest/schema/transcript"
import { describe, expect, it } from "vitest"

import { enteredOf, fillOf, saidOf, settingsOf, settled, tooLarge } from "../src/chat.ts"
import { chatOf, modelsOf } from "../src/demo-stories.ts"
import { joined } from "../src/draft.ts"

const offered = { commands: [{ name: "review", description: "" }], terminalCommands: ["login"] }
const files = [{ name: "a.png", mediaType: "image/png", url: null, content: new Uint8Array(4) }]

describe("the field of the chat", () => {
  it("tells a command of the chat from one of the terminal and from a message", () => {
    const entered = (text: string) => enteredOf({ text, files: [] }, offered)

    expect(entered("/review the\ntests")).toEqual({
      type: "control",
      control: { type: "command", name: "review", args: "the\ntests" },
    })
    expect(entered("/login")).toEqual({ type: "refused", reason: "/login works only in the agent's terminal." })
    expect(entered("/usr/bin/env is missing")).toEqual({ type: "message" })
    expect(enteredOf({ text: "/review", files }, offered).type).toBe("refused")
    expect(enteredOf({ text: "Look", files }, offered).type).toBe("message")
  })

  it("says what became of a change", () => {
    const control = { type: "model", provider: null, model: "opus" } as const
    const models = [{ modelId: "opus", name: "Opus", default: false }]

    const said = (status: "waiting" | "done" | "failed", text: string | null) =>
      saidOf({ controlId: "ctl_1", control, status, text }, models)

    expect(said("waiting", null)).toBe("Model Opus: waiting for the agent")
    expect(said("failed", "Not signed in")).toBe("Model Opus failed: Not signed in")
    expect(said("done", null)).toBeNull()
    expect(said("done", "Set model to Opus")).toBe("Model Opus: Set model to Opus")
  })

  it("puts a command back that failed or that vibestd forgot while it waited", () => {
    const control = { type: "command", name: "review", args: "" } as const
    const asked = (status: "waiting" | "done" | "failed") => [{ controlId: "ctl_1", control, status, text: null }]
    const typed = (waited: boolean) => [{ controlId: "ctl_1", text: "/review", waited }]
    const kept = (waited: boolean) => ({ text: "Then", files: [], typed: typed(waited) })
    const back = { text: "/review\n\nThen", files: [], typed: [] }

    expect(settled(kept(false), [])).toEqual(kept(false))
    expect(settled(kept(false), asked("waiting"))).toEqual(kept(true))
    expect(settled(kept(true), asked("done"))).toEqual({ text: "Then", files: [], typed: [] })
    expect(settled(kept(false), asked("failed"))).toEqual(back)
    expect(settled(kept(true), [])).toEqual(back)
  })

  it("says no effort when none is chosen", () => {
    const settings = settingsOf({ ...chatOf("opencode"), effort: null }, modelsOf("opencode"))

    expect(settings.map(({ label, value }) => [label, value])).toEqual([
      ["Model", "GLM 5.4"],
      ["Effort", null],
    ])
  })

  it("puts a message that comes back before what was typed since", () => {
    expect(joined({ text: "First", files }, { text: "Then", files: [] })).toEqual({ text: "First\n\nThen", files })
    expect([Transcript.mediaTypeOf("a.b.PNG"), Transcript.mediaTypeOf("notes")]).toEqual([
      "image/png",
      "application/octet-stream",
    ])
  })

  it("knows how full the context is, and which files are too large", () => {
    expect(fillOf({ tokens: 50_000, window: 200_000 })?.percent).toBe(25)
    expect(fillOf({ tokens: null, window: 200_000 })).toBeNull()
    expect(tooLarge(files)).toBeNull()
    expect(tooLarge([{ ...files[0]!, content: new Uint8Array(26 * 1024 * 1024) }])).toContain("25 MB")
  })
})
