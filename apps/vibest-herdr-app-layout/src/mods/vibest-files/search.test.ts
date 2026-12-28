import type { ContentMatches } from "@vibest/state/content-search"
import type { TreeRoot } from "@vibest/state/file-meta"
import { expect, it, vi } from "vitest"

import { ContentSearch, type Spawner, type Waiting } from "./search.ts"

it("runs one search at a time, and only the newest words wait behind it", async () => {
  const asked: string[] = []
  const answers: Array<(matches: ContentMatches) => void> = []

  const search = new ContentSearch((_cwd, _on, words) => {
    asked.push(words)

    return new Promise((resolve) => answers.push(resolve))
  })

  const waiting: Waiting = { sleep: async () => undefined, notify: () => undefined }
  const cx: Spawner = { spawn: (task) => void task(waiting) }

  const where: TreeRoot = { key: "here", cwd: "/here", on: null }

  search.want(cx, "Pi", where, 0)
  await vi.waitFor(() => expect(asked).toEqual(["Pi"]))

  for (const words of ["Pic", "Pick", "Pickup"]) search.want(cx, words, where, 0)

  answers[0]!({ hits: [], more: false })
  await vi.waitFor(() => expect(asked).toEqual(["Pi", "Pickup"]))
  expect(search.found).toBeNull()

  answers[1]!({ hits: [], more: false })
  await vi.waitFor(() => expect(search.found).not.toBeNull())
})
