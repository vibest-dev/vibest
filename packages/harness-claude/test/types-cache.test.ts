import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, assert, describe, it } from "@effect/vitest"

import { prepareClaudeTypes, sha256 } from "../script/prepare-claude-types.ts"

const dirs: string[] = []

const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-types-"))
  dirs.push(dir)

  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const bytes = (text: string) => new TextEncoder().encode(text)

const answering = (...answers: readonly (Response | Error)[]) => {
  const left = answers.values()

  return async () => {
    const next = left.next().value

    if (next instanceof Response) return next
    throw next ?? new Error("asked too often")
  }
}

const rejects = async <A>(run: () => Promise<A>, pattern: RegExp) => {
  try {
    await run()
  } catch (error) {
    assert.match(error instanceof Error ? error.message : String(error), pattern)

    return
  }

  throw new Error(`expected rejection ${pattern}`)
}

describe("claude types cache", () => {
  it("drops an unverified cache when the fetch is wrong or refused, without asking again", async () => {
    const dir = temp()
    const cache = path.join(dir, "cache.d.ts")
    const good = bytes("good")
    fs.writeFileSync(cache, "stale")
    await rejects(
      () =>
        prepareClaudeTypes({
          cachePath: cache,
          expectedSha256: sha256(good),
          url: "https://example.invalid/types",
          fetch: answering(new Response("wrong"), new Response("good")),
        }),
      /failed checksum/,
    )
    assert.isFalse(fs.existsSync(cache))

    fs.writeFileSync(cache, "stale again")
    await rejects(
      () =>
        prepareClaudeTypes({
          cachePath: cache,
          expectedSha256: sha256(good),
          url: "https://example.invalid/types",
          fetch: answering(new Response(null, { status: 404 }), new Response("good")),
        }),
      /returned 404/,
    )
    assert.isFalse(fs.existsSync(cache))
  })

  it("asks again when the server is busy or does not answer", async () => {
    const cache = path.join(temp(), "cache.d.ts")
    const good = bytes("good")

    const outcome = await prepareClaudeTypes({
      cachePath: cache,
      expectedSha256: sha256(good),
      url: "https://example.invalid/types",
      fetch: answering(new Response(null, { status: 503 }), new Error("offline"), new Response("good")),
    })

    assert.strictEqual(outcome, "acquired")
    assert.strictEqual(fs.readFileSync(cache, "utf8"), "good")
  })
})
