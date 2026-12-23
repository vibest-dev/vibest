import { binary } from "@vibest/cli/workspace"
import { Schema } from "effect"

import { cpuSeconds, identity, inWorld, quantile, run } from "./world.ts"

const sizes = [200, 1000]
const runs = 20
const defaultPageSize = 50
const idleMs = 15_000
const cpuMs = 60_000

const decodePage = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Array(Schema.Struct({ environmentId: Schema.Literal(identity.id), sessionId: Schema.String })),
      cursor: Schema.Struct({ next: Schema.optional(Schema.NullOr(Schema.NonEmptyString)) }),
      environments: Schema.Array(Schema.Unknown),
    }),
  ),
)

const time = async (cwd: string, env: Record<string, string>, sessionIds: ReadonlyArray<string>) => {
  const firstPage: Array<number> = []
  const traversal: Array<number> = []

  for (let i = 0; i < runs; i++) {
    const remaining = new Set(sessionIds)
    const cursors = new Set<string>()
    let cursor: string | undefined
    let elapsed = 0

    do {
      const args = cursor === undefined ? ["ls"] : ["ls", "--cursor", cursor]
      const started = performance.now()
      const r = await run(cwd, [binary, ...args], env)
      elapsed += performance.now() - started

      if (r.code !== 0)
        throw new Error(`vibest ${args.join(" ")} exited ${r.code}: ${r.stderr.trim() || r.stdout.trim()}`)

      if (cursor === undefined) firstPage.push(elapsed)
      const page = decodePage(r.stdout)
      const expected = Math.min(defaultPageSize, remaining.size)

      if (page.data.length !== expected) throw new Error(`vibest ls page listed ${page.data.length}, want ${expected}`)

      for (const { sessionId } of page.data) {
        if (!remaining.delete(sessionId)) throw new Error(`vibest ls repeated or unexpected session ${sessionId}`)
      }

      cursor = page.cursor.next ?? undefined

      if (cursor !== undefined) {
        if (remaining.size === 0 || cursors.has(cursor)) throw new Error(`vibest ls unexpected cursor ${cursor}`)
        cursors.add(cursor)
      }
    } while (cursor !== undefined)

    if (remaining.size > 0) throw new Error(`vibest ls missed ${remaining.size} sessions`)
    traversal.push(elapsed)
  }

  return { firstPage, traversal }
}

const one = (n: number) =>
  inWorld(
    n,
    () => null,
    async ({ directory, env, sessionIds, start }) => {
      const pid = await start()
      await Bun.sleep(idleMs)
      const { firstPage, traversal } = await time(directory, env, sessionIds)
      const before = cpuSeconds(pid)
      await Bun.sleep(cpuMs)
      const cpu = cpuSeconds(pid) - before

      console.log(
        [
          `n=${n}`,
          `ls_first_page_median_ms=${quantile(firstPage, 50).toFixed(1)}`,
          `ls_first_page_p95_ms=${quantile(firstPage, 95).toFixed(1)}`,
          `ls_traversal_median_ms=${quantile(traversal, 50).toFixed(1)}`,
          `ls_traversal_p95_ms=${quantile(traversal, 95).toFixed(1)}`,
          `idle_cpu_s=${cpu.toFixed(3)}`,
        ].join(" "),
      )
    },
  )

for (const n of sizes) await one(n)
