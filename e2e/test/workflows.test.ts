import { expect, test } from "bun:test"
import path from "node:path"

const root = path.join(import.meta.dirname, "../..")

test("every action from another repository is pinned by commit", async () => {
  const files = [...new Bun.Glob(".github/**/*.yml").scanSync({ cwd: root, dot: true })]

  const unpinned = (
    await Promise.all(
      files.map(async (file) =>
        [...(await Bun.file(path.join(root, file)).text()).matchAll(/uses:\s*([^\s#]+)/g)].flatMap(([, use]) =>
          use!.startsWith("./") || /@[0-9a-f]{40}$/.test(use!) ? [] : [`${file}: ${use}`],
        ),
      ),
    )
  ).flat()

  expect(files.length).toBeGreaterThan(3)
  expect(unpinned).toEqual([])
})
