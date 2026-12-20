import { createFileRoute } from "@tanstack/react-router"

import { AutomationDetailView } from "../views/automation-detail.tsx"
import { projectSearch } from "../views/project-data.ts"

function Automation() {
  const { automationId } = Route.useParams()
  const { env } = Route.useSearch()

  return <AutomationDetailView automationId={automationId} {...(env !== undefined && { environmentId: env })} />
}

export const Route = createFileRoute("/automation/$automationId")({
  component: Automation,
  validateSearch: projectSearch,
})
