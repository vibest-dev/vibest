import { afterEach, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { recordedModel } from "../src/recorded-model.ts"

const SESSION = "ses_0123456789abcdefghijABCDEF"

const dirs: Array<string> = []

afterEach(async () => {
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})

const oneTurn = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "replay-test-"))
  dirs.push(dir)

  await fs.writeFile(
    path.join(dir, "one.json"),
    JSON.stringify({
      version: 1,
      metadata: {},
      interactions: [
        {
          request: {
            path: "/v1/messages",
            body: { messages: [{ content: "hi", role: "user" }], model: "glm-5.4" },
          },
          response: {
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ type: "message", content: [{ type: "text", text: "done" }] }),
          },
        },
      ],
    }),
  )

  return dir
}

const replayOneTurn = async (inboxAfterwards: ReadonlyArray<string>) => {
  let replied = false

  const model = await recordedModel(
    "one",
    {},
    (held) => {
      const waiting = replied ? inboxAfterwards : []

      return {
        atRest: [...held].length > 0 || (replied && waiting.length === 0),
        busy: waiting.map((id) => `${id} (a message waiting in its inbox)`),
        ended: new Set<string>(),
      }
    },
    await oneTurn(),
  )

  const response = await fetch(`${model.url}/v1/messages`, {
    method: "POST",
    body: JSON.stringify({
      model: "glm-5.4",
      system: `You are session ${SESSION}.`,
      messages: [{ role: "user", content: "hi" }],
    }),
  })

  expect(response.status).toBe(200)
  replied = true

  return model
}

const toolTurn = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "replay-test-"))
  dirs.push(dir)

  await fs.writeFile(
    path.join(dir, "tool.json"),
    JSON.stringify({
      version: 1,
      metadata: {},
      interactions: [
        {
          request: {
            path: "/v1/messages",
            body: {
              messages: [
                { content: [{ content: "<tool output>", tool_use_id: "t1", type: "tool_result" }], role: "user" },
              ],
              model: "glm-5.4",
            },
          },
          response: { status: 200, contentType: "application/json", body: JSON.stringify({ type: "message" }) },
        },
      ],
    }),
  )

  return dir
}

const sendToolResult = async (isError: boolean) => {
  const model = await recordedModel(
    "tool",
    {},
    (held) => ({ atRest: [...held].length > 0, busy: [], ended: new Set<string>() }),
    await toolTurn(),
  )

  try {
    return await fetch(`${model.url}/v1/messages`, {
      method: "POST",
      body: JSON.stringify({
        model: "glm-5.4",
        system: `You are session ${SESSION}.`,
        messages: [
          {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "t1", content: "exit 1", is_error: isError }],
          },
        ],
      }),
    })
  } finally {
    model.stop()
  }
}

test("a tool call that failed in the replay does not match the recorded one that succeeded", async () => {
  expect((await sendToolResult(false)).status).toBe(200)
  expect((await sendToolResult(true)).status).toBe(500)
})

test("a replay whose requests all matched passes once the team is at rest", async () => {
  const model = await replayOneTurn([])

  try {
    await model.finish()
  } finally {
    model.stop()
  }
})

test("a replay fails when the last message was delivered twice and the copy still waits in an inbox", async () => {
  const model = await replayOneTurn([SESSION])

  try {
    await expect(model.finish()).rejects.toThrow(`the team is not at rest: ${SESSION} (a message waiting in its inbox)`)
  } finally {
    model.stop()
  }
})
