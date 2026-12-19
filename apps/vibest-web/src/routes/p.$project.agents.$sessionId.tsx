import { createFileRoute } from "@tanstack/react-router"

import { AgentView } from "../views/agent.tsx"
import { projectSearch } from "../views/project-data.ts"

function Agent() {
  const { project, sessionId } = Route.useParams()
  const { env } = Route.useSearch()

  return <AgentView projectId={project} sessionId={sessionId} {...(env !== undefined && { environmentId: env })} />
}

export const Route = createFileRoute("/p/$project/agents/$sessionId")({
  component: Agent,
  validateSearch: projectSearch,
})
