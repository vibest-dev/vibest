import path from "node:path"

import type { Transcript } from "@vibest/schema/transcript"

import { binary, expect, until, type World } from "./world.ts"

interface Following {
  readonly only: (text: string) => Promise<void>
  readonly grew: (...states: ReadonlyArray<string>) => Promise<void>
}

export const followingText = async (
  w: World,
  sessionId: string,
  at: { readonly cwd: string; readonly env: Record<string, string | undefined> },
  evidence: string,
  body: (live: Following) => Promise<void>,
) => {
  const written = path.join(w.root, "written")

  const following = Bun.spawn([binary, "api", "experimental.session.live", "--session-id", sessionId], {
    cwd: at.cwd,
    env: w.env(at.env),
    stdin: "ignore",
    stdout: Bun.file(written),
    stderr: "inherit",
  })

  const lines = async () => (await Bun.file(written).text()).split("\n").slice(0, -1)

  const states = async () =>
    (await lines()).map((line) =>
      (JSON.parse(line) as Transcript.Live).parts
        .map(({ type, text }) => (type === "reasoning" ? `(${text})` : text))
        .join(),
    )

  try {
    await body({
      only: (text) => until(`live: ${text || "nothing"}`, async () => ((await states()).at(-1) ?? "") === text, 60_000),
      grew: async (...wanted) => {
        const seen = await states()
        const left = seen.reduce((rest, state) => (state === rest[0] ? rest.slice(1) : rest), wanted)
        expect(
          left.length === 0,
          `the live text was ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)} in this order`,
        )
      },
    })
  } finally {
    following.kill()
    await following.exited
    await w.writeEvidence(evidence, (await lines()).join("\n"))
  }
}
