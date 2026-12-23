import { describe, expect, it } from "vitest"

import { enteredOf, saidOf, withCommand } from "../src/chat.ts"

const offered = { commands: [{ name: "review", description: "" }], terminalCommands: ["login"] }
const files = [{ name: "a.png", content: new Uint8Array() }]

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

  it("puts a chosen command in front of the draft, and in the place of another command", () => {
    expect(withCommand("review", "", offered)).toBe("/review ")
    expect(withCommand("review", "the tests", offered)).toBe("/review the tests")
    expect(withCommand("fix", "/review the tests", offered)).toBe("/fix the tests")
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
})
