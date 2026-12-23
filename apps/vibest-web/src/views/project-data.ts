import { useLive } from "@vibest/app-api/context"
import { useProjectGroupData } from "@vibest/app-api/project-data"
import type { ProjectGroup, ProjectMember } from "@vibest/state/project-groups"
import { Schema } from "effect"

export {
  cardOf,
  issueOwner,
  memberOf,
  ownerOf,
  type PlacedIssue,
  type ProjectData,
  type ProjectPlace,
  useDisconnected,
  useGroup,
  useGroups,
  useOpenAttention,
  useResolve,
} from "@vibest/app-api/project-data"

export const projectSearch = Schema.toStandardSchemaV1(Schema.Struct({ env: Schema.optional(Schema.String) }))

export const agentSearch = Schema.toStandardSchemaV1(
  Schema.Struct({
    env: Schema.optional(Schema.String),
    message: Schema.optional(Schema.String),
    text: Schema.optional(Schema.String),
  }),
)

export const projectLink = (member: ProjectMember) => ({
  params: { project: member.project.project.projectId },
  search: member.label === null ? {} : { env: member.environmentId },
})

export const useAt = () => {
  const local = useLive((s) => s.localEnvironmentId)

  return (projectId: string, environmentId: string) => ({
    params: { project: projectId },
    search: environmentId === local ? {} : { env: environmentId },
  })
}

const LAST_PROJECT = "vibest.lastProject"

export const rememberProject = (projectId: string): void => localStorage.setItem(LAST_PROJECT, projectId)

export const homeProject = (groups: readonly ProjectGroup[]): ProjectMember | undefined => {
  const last = localStorage.getItem(LAST_PROJECT)
  const members = groups.flatMap((g) => g.members)

  return members.find((m) => m.project.project.projectId === last) ?? groups[0]?.members[0]
}

export const useProjectData = useProjectGroupData
