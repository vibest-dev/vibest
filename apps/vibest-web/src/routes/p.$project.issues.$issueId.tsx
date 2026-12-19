import { createFileRoute } from "@tanstack/react-router"

import { IssueView } from "../views/issue.tsx"
import { projectSearch } from "../views/project-data.ts"

function Issue() {
  const { project, issueId } = Route.useParams()
  const { env } = Route.useSearch()

  return <IssueView issueId={issueId} projectId={project} {...(env !== undefined && { environmentId: env })} />
}

export const Route = createFileRoute("/p/$project/issues/$issueId")({
  component: Issue,
  validateSearch: projectSearch,
})
