import { projectPage } from "./project-page.ts"
import { projectTabs } from "./project-tabs.ts"
import { pulls } from "./pulls.ts"

export const logic = () => ({
  "project-page": projectPage(),
  "project-tabs": projectTabs(),
  pulls: pulls(),
})
