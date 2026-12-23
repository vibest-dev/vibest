import { gitRefs } from "./git-refs.ts"
import { projectPage } from "./project-page.ts"
import { projectTabs } from "./project-tabs.ts"
import { pulls } from "./pulls.ts"
import { worktrees } from "./worktrees.ts"

export const logic = () => ({
  "git-refs": gitRefs(),
  "project-page": projectPage(),
  "project-tabs": projectTabs(),
  pulls: pulls(),
  worktrees: worktrees(),
})
