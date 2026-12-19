import { createFileRoute } from "@tanstack/react-router"

import { AgentView } from "../views/agent.tsx"
import { projectSearch } from "../views/project-data.ts"

function Agent() {
  const { project, session } = Route.useParams()
  const { env } = Route.useSearch()

  return <AgentView projectId={project} sessionId={session} {...(env !== undefined && { environmentId: env })} />
}

export const Route = createFileRoute("/p/$project/agents/$session")({
  component: Agent,
  validateSearch: projectSearch,
})
