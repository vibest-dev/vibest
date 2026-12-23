import { type SpaceRow, spaceTree } from "../../src/space-tree.ts"
import { answers } from "./case.ts"

const tree = answers("spaceTree", (i: { spaces: readonly (SpaceRow & { readonly id: string })[] }) =>
  spaceTree(i.spaces).map((row) => ({ id: row.id, tree: row.tree })),
)

const api = { repo: "/api/.git", linked: false }
const linked = { repo: "/api/.git", linked: true }

export const spaceTrees = () => [
  tree("the worktrees of a repository are under its main checkout, in their order", {
    spaces: [
      { id: "fix", g: linked },
      { id: "notes", g: null },
      { id: "api", g: api },
      { id: "web", g: { repo: "/web/.git", linked: false } },
      { id: "docs", g: linked },
    ],
  }),
  tree("with two spaces for the main checkout they are under the first", {
    spaces: [
      { id: "api", g: api },
      { id: "fix", g: linked },
      { id: "api 2", g: api },
    ],
  }),
  tree("without a space for the main checkout a worktree stays where it is", {
    spaces: [
      { id: "fix", g: linked },
      { id: "notes", g: null },
    ],
  }),
]
