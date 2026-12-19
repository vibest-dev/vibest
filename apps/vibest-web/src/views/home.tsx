import { Navigate } from "@tanstack/react-router"
import { Page } from "@vibest/ui"
import { FolderIcon } from "lucide-react"

import { useLive } from "../app.tsx"
import { EmptyState } from "./common.tsx"
import { homeProject, projectLink, useGroups } from "./project-data.ts"

export function HomeView() {
  const groups = useGroups()
  const note = useLive((s) => s.note)
  const member = homeProject(groups)

  if (member) return <Navigate replace to="/p/$project" {...projectLink(member)} />

  if (note !== "") return null

  return (
    <Page width="narrow">
      <EmptyState description="Projects added with vibest show up here." icon={FolderIcon} title="No projects yet" />
    </Page>
  )
}
