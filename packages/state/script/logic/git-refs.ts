import { compareBase } from "../../src/git-refs.ts"
import { answers } from "./case.ts"

const base = answers("compareBase", (i: { forEachRef: string }) => compareBase(i.forEachRef))

export const gitRefs = () => [
  base("commits are compared with local main", {
    forEachRef: "refs/heads/main\t\nrefs/remotes/origin/main\t\n",
  }),
  base("without a local main, with the default branch of origin", {
    forEachRef: "refs/remotes/origin/HEAD\trefs/remotes/origin/trunk\nrefs/remotes/origin/main\t\n",
  }),
  base("without a known default branch, with main of origin", { forEachRef: "refs/remotes/origin/main\t\n" }),
  base("with none of them there is nothing to compare with", { forEachRef: "" }),
]
