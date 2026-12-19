import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query"
import {
  agentCards,
  type AgentCards,
  type Focus,
  focusOf,
  mergeIssues,
  projectRows,
  type VibestAttention,
  type VibestIssue,
} from "@vibest/state/project-focus"
import { type ProjectGroup, type ProjectMember, projectGroups } from "@vibest/state/project-groups"
import { watchState } from "@vibest/state/watch-state"
import { toastManager } from "@vibest/ui"
import { Schema } from "effect"
import { useMemo } from "react"

import { useApp, useLive } from "../app.tsx"
import { attentionKey, issuesKey } from "../queries.ts"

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

export const useGroup = (projectId: string, environmentId?: string) => {
  const groups = useGroups()

  for (const group of groups) {
    const member = memberOf(group, projectId, environmentId)

    if (member) return { group, member }
  }

  return null
}

export const projectLink = (member: ProjectMember) => ({
  params: { project: member.project.project.projectId },
  search: member.label === null ? {} : { env: member.environmentId },
})

export interface ProjectData {
  readonly loading: boolean
  readonly attention: readonly VibestAttention[]
  readonly issues: readonly VibestIssue[]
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

const NO_MEMBERS: readonly ProjectMember[] = []

export const useProjectData = (group: ProjectGroup | null): ProjectData => {
  const members = group?.members ?? NO_MEMBERS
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
      ),
    )

    const cards = agentCards(projectRows(group ?? undefined), issues)

    return { loading, attention, issues, cards, focus: focusOf(cards, issues, attention) }
  }, [group, members, updates, loading, asks.lists, listed.lists])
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
