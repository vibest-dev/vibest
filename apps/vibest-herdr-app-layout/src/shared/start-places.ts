import type { ProjectGroup } from "@vibest/state/project-groups"
import type { StartPlace, StartRequest } from "@vibest/state/project-page"

export const startPlace = (request: Pick<StartRequest, "places" | "environmentId">): StartPlace | undefined =>
  request.places.find((p) => p.environmentId === request.environmentId)

export const startPlaces = (group: ProjectGroup): StartPlace[] =>
  group.members.map(({ project, ...place }) => ({
    ...place,
    projectId: project.project.projectId,
    directory: project.project.directory,
  }))
