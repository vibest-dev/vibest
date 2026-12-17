import { afterEach, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { recordedModel } from "../src/recorded-model.ts"

const SESSION = "ses_0123456789abcdefghijABCDEF"
const TOOLS = [{ description: "run a command", input_schema: { type: "object" }, name: "bash" }]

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
            body: { messages: [{ content, role: "user" }], model: "glm-5.4", tools: TOOLS },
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

const request = (
  url: string,
  content: string,
  { key = SESSION as string | null, system = "", tools = TOOLS as ReadonlyArray<unknown> } = {},
) =>
  fetch(`${url}/v1/messages`, {
    method: "POST",
    headers: key === null ? {} : { "x-api-key": key },
    body: JSON.stringify({ model: "glm-5.4", system, messages: [{ role: "user", content }], tools }),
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

test("the same exit notice matches a short screen or the verified tail of a saved screen", async () => {
  const child = "ses_0123456789abCDEFGHIJKLMNOP"
  const projectId = "prj_0123456789abCDEFGHIJKLMNOP"

  const notice = (owner: string, screen: string) =>
    `<vibest-message>\n<message>\n${owner} (Run touch and sleep command) (pi) exited\n\nIts terminal shows${screen}\n</message>\n</vibest-message>`

  const root = await oneTurn(notice("<id:1>", ":\n<terminal:1>"))
  const dir = path.join(root, "tmp", `vibest-${process.getuid!()}`, projectId, "scratchpad")
  const file = path.join(dir, `spill_19b91561900_12xyz345_${child}_terminal.txt`)
  const lines = Array.from({ length: 73 }, (_, i) => `terminal line ${i}`)
  lines[72] = "x".repeat(201)
  const tail = [...lines.slice(-10, -1), `${"x".repeat(199)}…`].join("\n")

  const saved = (to: string) =>
    notice(child, ` (its last lines, each cut to 200 characters; the 73 lines read are saved to ${to}):\n\n${tail}`)

  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(file, lines.join("\n"))

  const check = async (text: string, ok: boolean, delivered: string | null = text, recipient = SESSION) => {
    const model = await recordedModel(
      "one",
      () => ({}),
      () => ({ atRest: true, busy: [], ended: new Set<string>() }),
      root,
    )

    try {
      model.expectExit({
        root,
        owner: child,
        recipient,
        notice: () =>
          delivered === null ? undefined : { projectId, text: delivered, title: "Run touch and sleep command" },
      })
      const response = await request(model.url, text)
      expect(response.status).toBe(ok ? 200 : 500)

      if (ok) await model.finish()
      else await expect(model.missed).rejects.toThrow("replay of")
    } finally {
      model.stop()
    }
  }

  const short = notice(child, ":\n\nshell prompt")
  await check(short, true)
  await check(saved(file), true)
  await check(short, false, null)
  await check(short, false, short, child)
  await check(short.replace("vibest-message", "vibest-agent-message"), false)
  await check(short.replace("shell prompt", ""), false)
  await check(short.replace("shell prompt", lines.join("\n")), false)
  await check(short, false, saved(file))
  await check("no notice", false)
  await check(short.replace(child, SESSION), false)
  await check(short.replace("exited", "exited during an execution"), false)
  await check(short.replace("shell prompt", "shell prompt\n\nNot delivered:\n\nwork"), false)
  await check(short.replace("shows:", "shows (other):"), false)
  await check(saved(file).replace("200 characters", "201 characters"), false)
  await check(saved(file).replace("73 lines", "72 lines"), false)
  await check(saved(file).replace(tail, "not its tail"), false)
  const wrongProject = file.replace(projectId, "prj_0123456789abABCDEFGHIJKLMN")
  const wrongOwner = file.replace(child, SESSION)
  await fs.mkdir(path.dirname(wrongProject), { recursive: true })
  await fs.copyFile(file, wrongProject)
  await fs.copyFile(file, wrongOwner)
  await check(saved(wrongProject), false)
  await check(saved(wrongOwner), false)
  await check(saved(file.replace("/scratchpad/", "/scratchpad/../scratchpad/")), false)
  await fs.unlink(file)
  await check(saved(file), false)
  await fs.symlink(wrongOwner, file)
  await check(saved(file), false)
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

test("the session comes from the request's key, not from the prompt", async () => {
  const other = "ses_0123456789abCDEFGHIJKLMNOP"
  const prompt = `<vibest>\nYou are session ${other}.\n- Session: ${other}\n</vibest>`

  const heldAs = async (options: Parameters<typeof request>[2]) => {
    const seen: Array<ReadonlySet<string>> = []

    const model = await recordedModel(
      "one",
      () => ({}),
      (held) => {
        seen.push(held)

        return { atRest: true, busy: [], ended: new Set<string>() }
      },
      await oneTurn(),
    )

    try {
      const response = await request(model.url, "hi", options)

      if (response.status === 200) await model.finish()
      else await expect(model.missed).rejects.toThrow("no recorded side request matches")

      return [...new Set(seen.flatMap((s) => [...s]))]
    } finally {
      model.stop()
    }
  }

  expect(await heldAs({ key: SESSION, system: prompt })).toEqual([SESSION])
  expect(await heldAs({ key: null, system: prompt })).toEqual([])
  expect(await heldAs({ key: SESSION, system: prompt, tools: [] })).toEqual([])
})
