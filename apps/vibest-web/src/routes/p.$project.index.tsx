import { createFileRoute } from "@tanstack/react-router"

import { projectSearch } from "../views/project-data.ts"
import { ProjectView } from "../views/project.tsx"

function Overview() {
  const { project } = Route.useParams()
  const { env } = Route.useSearch()

  return <ProjectView projectId={project} tab="overview" {...(env !== undefined && { environmentId: env })} />
}

export const Route = createFileRoute("/p/$project/")({
  component: Overview,
  validateSearch: projectSearch,
})
