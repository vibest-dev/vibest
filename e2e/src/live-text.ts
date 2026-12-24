import path from "node:path"

import type { Transcript } from "@vibest/schema/transcript"

import { binary, until, type World } from "./world.ts"

interface Following {
  readonly lines: () => Promise<ReadonlyArray<string>>
  readonly only: (text: string) => Promise<void>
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

  const shown = async () =>
    (JSON.parse((await lines()).at(-1) ?? '{"parts":[]}') as Transcript.Live).parts.map((part) => part.text).join()

  try {
    await body({
      lines,
      only: async (text) => {
        await until(`live: ${text || "nothing"}`, async () => (await shown()) === text, 60_000)
      },
    })
  } finally {
    following.kill()
    await following.exited
    await w.writeEvidence(evidence, (await lines()).join("\n"))
  }
}
