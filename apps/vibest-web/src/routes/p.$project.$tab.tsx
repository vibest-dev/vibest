import { createFileRoute } from "@tanstack/react-router"

import { NotFound } from "../views/common.tsx"
import { projectSearch } from "../views/project-data.ts"
import { ProjectView } from "../views/project.tsx"

function Tab() {
  const { project, tab } = Route.useParams()
  const { env } = Route.useSearch()

  if (tab !== "agents" && tab !== "issues") return <NotFound />

  return <ProjectView projectId={project} tab={tab} {...(env !== undefined && { environmentId: env })} />
}

export const Route = createFileRoute("/p/$project/$tab")({
  component: Tab,
  validateSearch: projectSearch,
})
