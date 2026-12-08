import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { ciSecretIn, copyEvidence, privateIn, redactor, redactWith } from "../src/world/redact.ts"

test("evidence loses the user's model value but keeps longer names that contain it", () => {
  const text = JSON.stringify({
    defaultModel: "opus",
    models: ["claude-opus-9", "opus"],
    doctor: "runs opus by default",
  })

  const out = redactWith(text, ["s3cret"], ["opus"])
  expect(privateIn(out, ["opus"])).toEqual([])
  expect(out).toContain("claude-opus-9")
  expect(out).toContain('"defaultModel":"<redacted>"')
  expect(privateIn(text, ["opus"])).toEqual(["opus"])
  expect(redactWith("key s3cret!", ["s3cret"], [])).toBe("key <redacted>!")
})

test("copied pty evidence is redacted and otherwise kept byte for byte", async () => {
  const from = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-pty-from-"))
  const to = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-pty-to-"))
  const bytes = [0x1b, 0x5d, 0xff, 0x00, ...Buffer.from(" ok\n")]
  await fs.mkdir(path.join(from, "a"))
  await fs.writeFile(path.join(from, "a/out.pty"), Buffer.from(bytes))
  await fs.writeFile(path.join(from, "screen.txt"), "model opus ready")
  await copyEvidence({}, from, to, ["opus"])
  expect([...(await fs.readFile(path.join(to, "a/out.pty")))]).toEqual(bytes)
  expect(await fs.readFile(path.join(to, "screen.txt"), "utf8")).toBe("model <redacted> ready")
})

test("the CI secrets of the agent tier, the provider address among them, are redacted from evidence", async () => {
  const planted = {
    FX_TCPA_KEY: "planted-key-0123",
    VIBEST_E2E_GLM_URL: "https://planted-glm.invalid:8443/api/anthropic",
    GEMINI_API_KEY: "planted-gemini-4567",
  }

  const saved = Object.fromEntries(Object.keys(planted).map((name) => [name, process.env[name]]))
  Object.assign(process.env, planted)

  try {
    const text = `POST ${planted.VIBEST_E2E_GLM_URL}/v1/messages key=${planted.FX_TCPA_KEY} gemini ${planted.GEMINI_API_KEY}`
    const from = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-ci-from-"))
    const to = await fs.mkdtemp(path.join(os.tmpdir(), "vbe-ci-to-"))
    await fs.writeFile(path.join(from, "log.txt"), text)
    await copyEvidence({}, from, to, [])
    const outs = [redactor({})(text), await fs.readFile(path.join(to, "log.txt"), "utf8")]

    for (const out of outs) for (const value of Object.values(planted)) expect(out).not.toContain(value)
    expect(outs[0]).toBe("POST <redacted>/v1/messages key=<redacted> gemini <redacted>")

    const forms = [
      "connect ECONNREFUSED planted-glm.invalid:8443",
      "getaddrinfo ENOTFOUND planted-glm.invalid",
      "fetch https://planted-glm.invalid:8443/ failed",
      "base https://planted-glm.invalid:8443/api/anthr\nopic/v1/messages",
    ]

    for (const line of forms) {
      expect(ciSecretIn(line).length).toBeGreaterThan(0)
      expect(redactor({})(line)).not.toContain("planted-glm.invalid")
    }
  } finally {
    for (const [name, value] of Object.entries(saved))
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
  }
})
