import { expect, it } from "vitest"

import { type SpaceRow, spaceTree } from "../src/space-tree.ts"

const space = (name: string, g: SpaceRow["g"] = null) => ({ name, g })
const main = (repo: string) => ({ repo, linked: false })
const worktree = (repo: string) => ({ repo, linked: true })

const drawn = (rows: readonly ReturnType<typeof space>[]) =>
  spaceTree(rows).map(({ name, tree }) => (tree === null ? name : `${tree} ${name}`))

it("puts the worktrees of a repository under its main checkout, in their order", () => {
  expect(
    drawn([
      space("fix", worktree("api")),
      space("notes"),
      space("api", main("api")),
      space("web", main("web")),
      space("docs", worktree("api")),
    ]),
  ).toEqual(["notes", "api", "├─ fix", "└─ docs", "web"])
})

it("lists them once when the main checkout has two spaces", () => {
  expect(drawn([space("api", main("api")), space("fix", worktree("api")), space("api 2", main("api"))])).toEqual([
    "api",
    "└─ fix",
    "api 2",
  ])
})

it("leaves a worktree in its place while no space shows its main checkout", () => {
  expect(drawn([space("fix", worktree("api")), space("notes")])).toEqual(["fix", "notes"])
})
