import fs from "node:fs"

import { assert, describe, it } from "@effect/vitest"
import { textFiles } from "@vibest/core/fakes/files"
import { Effect } from "effect"

import { copilot as copilotWith } from "../src/copilot.ts"

const queued = fs.readFileSync(new URL("./fixtures/copilot-queued.jsonl", import.meta.url), "utf8")

const copilot = copilotWith(textFiles(() => queued, []))

describe("Copilot CLI, over what 1.0.129 showed and wrote", () => {
  it("copilot's start answers the folder trust question, and not the plan menu", async () => {
    const pressed = async (screen: string) => {
      const keys: Array<string> = []
      const start = await Effect.runPromise(copilot.startup!)

      await Effect.runPromise(
        start({
          screen: Effect.succeed(screen),
          logFile: "",
          sendKeys: (sent) => Effect.sync(() => void keys.push(...sent)),
        }),
      )

      return keys
    }

    assert.deepStrictEqual(
      await pressed(
        " Confirm folder trust\n Do you trust the files in this folder?\n ❯ 1. Yes\n   2. Yes, and remember this folder for future sessions",
      ),
      ["enter"],
    )
    assert.deepStrictEqual(
      await pressed("Plan Ready for Review\n❯ 1. Accept plan and continue in Autopilot execution mode"),
      [],
    )
  })

  it("copilot's plan is refused to a scheduled agent, as its review menu waits for a person", () => {
    const call = { toolName: "exit_plan_mode", toolArgs: { summary: "PLAN-LINE one\nPLAN-LINE two" } }

    assert.isTrue(copilot.asksForPlan!(call))
    assert.isFalse(copilot.asksForPlan!({ toolName: "bash", toolArgs: { command: "ls" } }))
  })

  it("copilot's turn ends with the answer before its own stop, not a queued message's", async () => {
    const stop = { transcriptPath: "/queued.jsonl", stopReason: "end_turn", timestamp: 1798875889870 }
    const end = await Effect.runPromise(copilot.executionEnd!(stop))

    assert.match(end!.reply, /^unmatched:/)
  })
})
