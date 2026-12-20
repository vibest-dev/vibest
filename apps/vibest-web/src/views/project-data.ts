import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query"
import {
  type AgentCard,
  agentCards,
  type AgentCards,
  type Focus,
  focusOf,
  mergeIssues,
  type OpenAsk,
  openAttention,
  projectRows,
  type VibestAttention,
  type VibestIssue,
} from "@vibest/state/project-focus"
import { type ProjectGroup, type ProjectMember, projectGroups } from "@vibest/state/project-groups"
import type { VibestSession } from "@vibest/state/vibest-model"
import { watchState } from "@vibest/state/watch-state"
import { toastManager } from "@vibest/ui"
import { Schema } from "effect"
import { useMemo } from "react"

import type { VibestAutomation } from "../api.ts"
import { useApp, useLive } from "../app.tsx"
import { attentionKey, automationsKey, issuesKey } from "../queries.ts"

export const projectSearch = Schema.toStandardSchemaV1(Schema.Struct({ env: Schema.optional(Schema.String) }))

export const useGroups = (): readonly ProjectGroup[] => {
  const state = useLive((s) => s)

  return useMemo(() => projectGroups(watchState(state)), [state])
}

export const memberOf = (group: ProjectGroup, projectId: string, environmentId?: string): ProjectMember | undefined =>
  group.members.find(
    (m) =>
      m.project.project.projectId === projectId && (environmentId === undefined || m.environmentId === environmentId),
  )

export interface ProjectPlace {
  readonly group: ProjectGroup
  readonly member: ProjectMember
}

export const useGroup = (projectId: string, environmentId?: string): ProjectPlace | null => {
  const groups = useGroups()
  const group = groups.find((g) => memberOf(g, projectId, environmentId) !== undefined)
  const member = group && memberOf(group, projectId, environmentId)

  return group && member ? { group, member } : null
}

export const ownerOf = (group: ProjectGroup, place: { projectId: string; environmentId: string }): ProjectMember =>
  memberOf(group, place.projectId, place.environmentId) ?? group.members[0]!

export const issueOwner =
  (group: ProjectGroup, issues: readonly PlacedIssue[]) =>
  (issue: VibestIssue): ProjectMember => {
    const placed = issues.find((i) => i.issueId === issue.issueId && i.projectId === issue.projectId)

    return placed ? ownerOf(group, placed) : group.members[0]!
  }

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

export type PlacedIssue = VibestIssue & { readonly environmentId: string }

export interface ProjectData {
  readonly loading: boolean
  readonly attention: readonly VibestAttention[]
  readonly issues: readonly PlacedIssue[]
  readonly cards: AgentCards
  readonly focus: Focus
}

const LAST_PROJECT = "vibest.lastProject"

export const rememberProject = (projectId: string): void => localStorage.setItem(LAST_PROJECT, projectId)

export const homeProject = (groups: readonly ProjectGroup[]): ProjectMember | undefined => {
  const last = localStorage.getItem(LAST_PROJECT)
  const members = groups.flatMap((g) => g.members)

  return members.find((m) => m.project.project.projectId === last) ?? groups[0]?.members[0]
}

export const useProjectData = (place: ProjectPlace | null): ProjectData => {
  const group = place?.group ?? null
  const members = group?.members ?? []
  const { api } = useApp()
  const updates = useLive((s) => s.issues)

  const asks = useQueries({
    queries: members.map((m) => ({
      queryKey: attentionKey(m.environmentId, m.project.project.projectId),
      queryFn: () => api.attention(m.project.project.projectId, m.environmentId),
    })),
    combine: (results) => ({ pending: results.some((r) => r.isPending), lists: results.map((r) => r.data ?? []) }),
  })

  const listed = useQueries({
    queries: members.map((m) => ({
      queryKey: issuesKey(m.environmentId, m.project.project.projectId),
      queryFn: () => api.issues(m.project.project.projectId, m.environmentId),
    })),
    combine: (results) => ({ pending: results.some((r) => r.isPending), lists: results.map((r) => r.data ?? []) }),
  })

  const loading = asks.pending || listed.pending

  return useMemo(() => {
    const attention = asks.lists.flat()

    const issues = members.flatMap((m, i) =>
      mergeIssues(
        listed.lists[i] ?? [],
        updates.filter((u) => u.environmentId === m.environmentId && u.projectId === m.project.project.projectId),
      ).map((issue) => ({ ...issue, environmentId: m.environmentId })),
    )

    const cards = agentCards(projectRows(group ?? undefined), issues)

    return { loading, attention, issues, cards, focus: focusOf(cards, issues, attention) }
  }, [group, members, updates, loading, asks.lists, listed.lists])
}

export const cardOf = (
  session: VibestSession["session"],
  local: boolean,
  issues: readonly VibestIssue[],
): AgentCard => {
  const row = {
    session: { session, local, parent: session.parentSessionId, address: null, status: "unknown" as const, branch: "" },
    depth: 0,
  }

  const { active, finished } = agentCards([row], issues)

  return [...active, ...finished][0]!
}

export const useOpenAttention = (): { readonly loading: boolean; readonly open: readonly OpenAsk[] } => {
  const { api } = useApp()
  const groups = useGroups()
  const members = groups.flatMap((group) => group.members.map((member) => ({ group, member })))

  return useQueries({
    queries: members.map(({ member: m }) => ({
      queryKey: attentionKey(m.environmentId, m.project.project.projectId),
      queryFn: () => api.attention(m.project.project.projectId, m.environmentId),
    })),
    combine: (results) => {
      const key = (m: ProjectMember) => `${m.environmentId}:${m.project.project.projectId}`
      const lists = new Map(members.map(({ member }, i) => [key(member), results[i]?.data]))

      return {
        loading: results.some((r) => r.isPending),
        open: openAttention(groups, (member) => lists.get(key(member))),
      }
    },
  })
}

export const useAutomations = (): { readonly loading: boolean; readonly automations: readonly VibestAutomation[] } => {
  const { api } = useApp()
  const environments = [...new Set(useGroups().flatMap((g) => g.members.map((m) => m.environmentId)))]

  return useQueries({
    queries: environments.map((environmentId) => ({
      queryKey: automationsKey(environmentId),
      queryFn: () => api.automations(environmentId),
      staleTime: 0,
      refetchOnMount: "always" as const,
      refetchOnWindowFocus: "always" as const,
    })),
    combine: (results) => ({
      loading: results.some((r) => r.isPending),
      automations: results.flatMap((r) => r.data ?? []),
    }),
  })
}

export const usePause = () => {
  const { api } = useApp()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (item: { automationId: string; environmentId: string; paused: boolean }) => api.pauseAutomation(item),
    onSuccess: (_, item) => {
      toastManager.add({ title: item.paused ? "Automation paused" : "Automation resumed", type: "success" })
      void queryClient.invalidateQueries({ queryKey: automationsKey(item.environmentId) })
    },
    onError: (error) => {
      toastManager.add({ title: "Couldn't change the automation", description: String(error), type: "error" })
    },
  })
}

export const useResolve = () => {
  const { api } = useApp()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ item, message }: { item: VibestAttention; message?: string }) =>
      api.resolveAttention({
        attentionId: item.attentionId,
        projectId: item.projectId,
        environmentId: item.environmentId,
        ...(message !== undefined && { message }),
      }),
    onSuccess: (_, { item, message }) => {
      toastManager.add({ title: message === undefined ? "Request dismissed" : "Reply sent", type: "success" })
      void queryClient.invalidateQueries({ queryKey: attentionKey(item.environmentId, item.projectId) })
    },
    onError: (error) => {
      toastManager.add({ title: "Couldn't send", description: String(error), type: "error" })
    },
  })
}
