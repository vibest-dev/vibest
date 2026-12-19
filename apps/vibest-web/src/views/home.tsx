import { Link } from "@tanstack/react-router"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { Card, CardDescription, CardHeader, CardPanel, CardTitle, Page, PageHeader } from "@vibest/ui"
import { FolderIcon } from "lucide-react"

import { EmptyState, FocusSections } from "./common.tsx"
import { projectLink, useGroups, useProjectData } from "./project-data.ts"

function ProjectCard({ group }: { group: ProjectGroup }) {
  const data = useProjectData(group)

  return (
    <Card>
      <CardHeader>
        <CardTitle render={<Link to="/p/$project" {...projectLink(group.members[0]!)} />}>{group.label}</CardTitle>
        <CardDescription>{data.loading ? "Loading…" : data.focus.headline}</CardDescription>
      </CardHeader>
      <CardPanel>
        <FocusSections data={data} />
      </CardPanel>
    </Card>
  )
}

export function HomeView() {
  const groups = useGroups()

  return (
    <Page>
      <PageHeader description="What needs you across your projects." title="Home" />
      {groups.length === 0 ? (
        <EmptyState description="Projects added with vibest show up here." icon={FolderIcon} title="No projects yet" />
      ) : (
        groups.map((group) => <ProjectCard group={group} key={group.key} />)
      )}
    </Page>
  )
}
