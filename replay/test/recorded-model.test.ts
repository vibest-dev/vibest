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

const oneTurn = async (content = "hi") => {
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
            body: { messages: [{ content, role: "user" }], model: "glm-5.4" },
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

const request = (url: string, content: string) =>
  fetch(`${url}/v1/messages`, {
    method: "POST",
    body: JSON.stringify({
      model: "glm-5.4",
      system: `You are session ${SESSION}.`,
      messages: [{ role: "user", content }],
    }),
  })

const replayOneTurn = async (inboxAfterwards: ReadonlyArray<string>) => {
  let replied = false

  const model = await recordedModel(
    "one",
    () => ({}),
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

  const response = await request(model.url, "hi")

  expect(response.status).toBe(200)
  replied = true

  return model
}

test("agent envelopes must identify the local environment, not just any UUID", async () => {
  const local = "00000000-0000-4000-8000-000000000001"
  const other = "00000000-0000-4000-8000-000000000002"

  const envelope = (session: string, environment: string) =>
    [
      "<vibest-agent-message>",
      `<session-id>${session}</session-id>`,
      ...(environment ? [`<environment-id>${environment}</environment-id>`] : []),
      "<message>",
      "hi",
      "</message>",
      "</vibest-agent-message>",
    ].join("\n")

  const dir = await oneTurn(envelope("<id:1>", "<environment>"))

  for (const id of [local, other, ""]) {
    let environment = ""

    const model = await recordedModel(
      "one",
      () => ({ environment: [environment] }),
      () => ({ atRest: true, busy: [], ended: new Set<string>() }),
      dir,
    )

    try {
      environment = local
      const response = await request(model.url, envelope(SESSION, id))
      expect(response.status).toBe(id === local ? 200 : 500)

      if (id === local) await model.finish()
      else await expect(model.missed).rejects.toThrow("no held request is the recorded one")
    } finally {
      model.stop()
    }
  }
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
