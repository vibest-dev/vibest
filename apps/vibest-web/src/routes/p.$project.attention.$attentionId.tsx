import { createFileRoute } from "@tanstack/react-router"

import { projectSearch } from "../views/project-data.ts"
import { ProjectView } from "../views/project.tsx"

function Attention() {
  const { project, attentionId } = Route.useParams()
  const { env } = Route.useSearch()

  return (
    <ProjectView
      focusId={attentionId}
      projectId={project}
      tab="overview"
      {...(env !== undefined && { environmentId: env })}
    />
  )
}

export const Route = createFileRoute("/p/$project/attention/$attentionId")({
  component: Attention,
  validateSearch: projectSearch,
})
