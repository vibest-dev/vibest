import { expect, test } from "bun:test"

import { sendOrReply, toolCall } from "../src/fake-model.ts"
import { exitStatusOf } from "../src/world.ts"

test("an exit status file counts as published only once it holds an integer", () => {
  expect(exitStatusOf("")).toBeUndefined()
  expect(exitStatusOf("\n")).toBeUndefined()
  expect(exitStatusOf("2\n")).toBe(2)
  expect(exitStatusOf("0\n")).toBe(0)
})

test("the simulated agent uses the creator's full send command here and in another environment", () => {
  for (const route of ["", "--environment-id 00000000-0000-4000-8000-000000000002 "]) {
    const send = `vibest send ${route}ses_0123456789abABCDEFGHIJKLMN`
    const system = `To send it your report or a message, run \`${send} -- '<message>'\` in your shell.`
    expect(sendOrReply([{ role: "system", content: system }], "done")).toBe(
      toolCall("call-send", "bash", { command: `${send} -- 'done'` }),
    )
  }
})
