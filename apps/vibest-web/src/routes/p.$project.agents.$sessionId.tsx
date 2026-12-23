import { createFileRoute } from "@tanstack/react-router"

import { AgentView } from "../views/agent.tsx"
import { agentSearch } from "../views/project-data.ts"

function Agent() {
  const { project, sessionId } = Route.useParams()
  const { env, message, text } = Route.useSearch()

  return (
    <AgentView
      projectId={project}
      sessionId={sessionId}
      {...(env !== undefined && { environmentId: env })}
      {...(message !== undefined && { said: { message, text: text ?? "" } })}
    />
  )
}

export const Route = createFileRoute("/p/$project/agents/$sessionId")({
  component: Agent,
  validateSearch: agentSearch,
})
