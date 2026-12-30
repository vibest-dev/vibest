import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query"
import type { Subscription } from "@vibest/schema/subscription"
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
import { isDisconnected, type VibestSession, type WatchedState } from "@vibest/state/vibest-model"
import { useMemo } from "react"

import type { VibestAutomation } from "./api.ts"
import { useApp, useLive } from "./context.ts"
import { attentionKey, automationsKey, issuesKey, usageKey } from "./queries.ts"

const grouped = new WeakMap<WatchedState, readonly ProjectGroup[]>()

const groupsOf = (state: WatchedState): readonly ProjectGroup[] => {
  const groups = grouped.get(state) ?? projectGroups(state)

  grouped.set(state, groups)

  return groups
}

export const useGroups = (): readonly ProjectGroup[] => useLive(groupsOf)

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

  for (const group of groups) {
    const member = memberOf(group, projectId, environmentId)

    if (member) return { group, member }
  }

  return null
}

export const ownerOf = (group: ProjectGroup, place: { projectId: string; environmentId: string }): ProjectMember =>
  memberOf(group, place.projectId, place.environmentId) ?? group.members[0]!

export type PlacedIssue = VibestIssue & { readonly environmentId: string }

export const issueOwner =
  (group: ProjectGroup, issues: readonly PlacedIssue[]) =>
  (issue: VibestIssue): ProjectMember => {
    const placed = issues.find((i) => i.issueId === issue.issueId && i.projectId === issue.projectId)

    return placed ? ownerOf(group, placed) : group.members[0]!
  }

export interface ProjectData {
  readonly loading: boolean
  readonly missing: boolean
  readonly attention: readonly VibestAttention[]
  readonly issues: readonly PlacedIssue[]
  readonly cards: AgentCards
  readonly focus: Focus
}

export interface AttentionRead {
  readonly environmentId: string
  readonly count: number
  readonly fetching: boolean
}

const useAttention = (environmentIds: readonly string[]) => {
  const { api } = useApp()
  const queryClient = useQueryClient()

  const asked = [...new Set(environmentIds)]

  return useQueries({
    queries: asked.map((environmentId) => ({
      queryKey: attentionKey(environmentId),
      queryFn: () => api.attention(environmentId),
    })),
    combine: (results) => ({
      pending: asked.filter((_, i) => results[i]?.isPending === true),
      unread: asked.filter((_, i) => results[i]?.isFetchedAfterMount !== true),
      reads: asked.map((environmentId, i): AttentionRead => ({
        environmentId,
        count: queryClient.getQueryState(attentionKey(environmentId))?.dataUpdateCount ?? 0,
        fetching: results[i]?.isFetching === true,
      })),
      asks: results.flatMap((each) => each.data ?? []),
    }),
  })
}

const asksOf = (asks: readonly VibestAttention[], { environmentId, project }: ProjectMember) =>
  asks.filter((ask) => ask.environmentId === environmentId && ask.projectId === project.project.projectId)

export const useProjectGroupData = (place: ProjectPlace | null): ProjectData => {
  const group = place?.group ?? null
  const members = group?.members ?? []
  const { api } = useApp()
  const updates = useLive((s) => s.issues)

  const { pending, asks } = useAttention(members.map(({ environmentId }) => environmentId))

  const listed = useQueries({
    queries: members.map((m) => ({
      queryKey: issuesKey(m.environmentId, m.project.project.projectId),
      queryFn: () => api.issues(m.project.project.projectId, m.environmentId),
    })),
    combine: (results) => ({
      pending: results.some((r) => r.isPending),
      missing: results.some((r) => r.data === undefined),
      lists: results.map((r) => r.data ?? []),
    }),
  })

  const loading = pending.length > 0 || listed.pending
  const { missing } = listed

  return useMemo(() => {
    const attention = members.flatMap((member) => asksOf(asks, member))

    const issues = members.flatMap((m, i) =>
      mergeIssues(
        listed.lists[i] ?? [],
        updates.filter((u) => u.environmentId === m.environmentId && u.projectId === m.project.project.projectId),
      ).map((issue) => ({ ...issue, environmentId: m.environmentId })),
    )

    const cards = agentCards(projectRows(group ?? undefined), issues)

    return { loading, missing, attention, issues, cards, focus: focusOf(cards, issues, attention) }
  }, [group, members, updates, loading, missing, asks, listed.lists])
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

export type { OpenAsk }

export const useOpenAttention = () => {
  const groups = useGroups()

  const { pending, unread, reads, asks } = useAttention(
    groups.flatMap(({ members }) => members.map(({ environmentId }) => environmentId)),
  )

  const open = useMemo(() => openAttention(groups, (member) => asksOf(asks, member)), [groups, asks])

  return { loading: pending.length > 0, pending, unread, reads, open }
}

export interface Automations {
  readonly loading: boolean
  readonly missing: boolean
  readonly automations: readonly VibestAutomation[]
}

export const useAutomations = (): Automations => {
  const { api } = useApp()
  const environments = [...new Set(useGroups().flatMap((g) => g.members.map((m) => m.environmentId)))]

  return useQueries({
    queries: environments.map((environmentId) => ({
      queryKey: automationsKey(environmentId),
      queryFn: () => api.automations(environmentId),
      gcTime: Number.POSITIVE_INFINITY,
    })),
    combine: (results) => ({
      loading: results.some((r) => r.isPending),
      missing: results.some((r) => r.data === undefined),
      automations: results.flatMap((r) => r.data ?? []),
    }),
  })
}

export interface PlacedUsage extends Subscription {
  readonly environmentId: string
  readonly machine: string | null
}

export const useUsage = (): readonly PlacedUsage[] => {
  const { api } = useApp()
  const machines = [...new Map(useGroups().flatMap((g) => g.members.map((m) => [m.environmentId, m.label] as const)))]

  return useQueries({
    queries: machines.map(([environmentId]) => ({
      queryKey: usageKey(environmentId),
      queryFn: () => api.usage(environmentId),
    })),
    combine: (results) =>
      machines.flatMap(([environmentId, machine], i) =>
        (results[i]?.data ?? [])
          .filter((usage) => usage.limits.length > 0)
          .map((usage) => ({ ...usage, environmentId, machine })),
      ),
  })
}

export const useDisconnected = (environmentId: string): boolean =>
  useLive((state) => isDisconnected(state, environmentId))

export const usePause = () => {
  const { api, notify } = useApp()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (item: { automationId: string; environmentId: string; paused: boolean }) => api.pauseAutomation(item),
    onSuccess: (_, item) => {
      notify.done(item.paused ? "Automation paused" : "Automation resumed")
      void queryClient.invalidateQueries({ queryKey: automationsKey(item.environmentId) })
    },
    onError: (error) => {
      notify.failed("Couldn't change the automation", error)
    },
  })
}

export const useResolve = () => {
  const { api, notify } = useApp()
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
      notify.done(message === undefined ? "Dismissed" : "Answer sent")
      void queryClient.invalidateQueries({ queryKey: attentionKey(item.environmentId) })
    },
    onError: (error) => {
      notify.failed("Couldn't send", error)
    },
  })
}
