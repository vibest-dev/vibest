import { expect, test } from "bun:test"

import { checkout } from "../src/world.ts"
import { ensureCommit, OLDER_COMMIT } from "../src/world/release-build.ts"

test("the older release's commit is fetched when this checkout lacks it, as a shallow CI clone does", async () => {
  await ensureCommit(OLDER_COMMIT)
  const env = { ...process.env }
  delete env.VIBEST_REAP_FILE
  const tree = Bun.spawnSync(["git", "cat-file", "-e", `${OLDER_COMMIT}^{tree}`], { cwd: checkout, env })
  expect(tree.exitCode).toBe(0)
}, 120_000)
