import { Navigate } from "@tanstack/react-router"
import { useLive } from "@vibest/app-api/context"
import { useGroups } from "@vibest/app-api/project-data"
import { Page } from "@vibest/ui"
import { FolderIcon } from "lucide-react"

import { EmptyState } from "./common.tsx"
import { homeProject, projectLink } from "./project-data.ts"

export function HomeView() {
  const groups = useGroups()
  const note = useLive((s) => s.note)
  const member = homeProject(groups)

  if (member) return <Navigate replace to="/p/$project" {...projectLink(member)} />

  if (note !== "") return null

  return (
    <Page>
      <EmptyState description="Projects added with vibest show up here." icon={FolderIcon} title="No projects yet" />
    </Page>
  )
}
