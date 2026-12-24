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
import { isDisconnected, type VibestEnvironment, type VibestSession } from "@vibest/state/vibest-model"
import { useMemo } from "react"

import type { VibestAutomation } from "./api.ts"
import { useApp, useLive } from "./context.ts"
import { attentionKey, automationsKey, issuesKey, usageKey } from "./queries.ts"

export const useGroups = (): readonly ProjectGroup[] => {
  const state = useLive((s) => s)

  return useMemo(() => projectGroups(state), [state])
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
  readonly attention: readonly VibestAttention[]
  readonly issues: readonly PlacedIssue[]
  readonly cards: AgentCards
  readonly focus: Focus
}

export const HERE = "This computer"

const ENVIRONMENT_STATE: Readonly<Record<VibestEnvironment["status"], string | null>> = {
  connected: null,
  connecting: "connecting",
  needs_login: "needs login",
  needs_upgrade: "other version",
  unreachable: "unreachable",
}

export interface MachineSection {
  readonly environmentId: string
  readonly name: string
  readonly local: boolean
  readonly state: string | null
  readonly places: readonly ProjectPlace[]
}

export const machineSections = (
  groups: readonly ProjectGroup[],
  localEnvironmentId: string | null,
  environments: readonly VibestEnvironment[],
): readonly MachineSection[] => {
  const placesOn = (environmentId: string): readonly ProjectPlace[] =>
    groups.flatMap((group) =>
      group.members.filter((m) => m.environmentId === environmentId).map((member) => ({ group, member })),
    )

  if (localEnvironmentId === null) return []

  return [
    { environmentId: localEnvironmentId, name: HERE, local: true, state: null, places: placesOn(localEnvironmentId) },
    ...[...environments]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => ({
        environmentId: e.environmentId,
        name: e.name,
        local: false,
        state: ENVIRONMENT_STATE[e.status],
        places: placesOn(e.environmentId),
      })),
  ]
}

export const useMachineSections = (): readonly MachineSection[] => {
  const groups = useGroups()
  const localEnvironmentId = useLive((s) => s.localEnvironmentId)
  const environments = useLive((s) => s.environments)

  return useMemo(
    () => machineSections(groups, localEnvironmentId, environments),
    [groups, localEnvironmentId, environments],
  )
}

export const useProjectData = (place: ProjectPlace | null): ProjectData => {
  const group = place?.group ?? null
  const viewed = place?.member ?? null
  const { api } = useApp()
  const updates = useLive((s) => s.issues)

  const asks = useQueries({
    queries: (viewed === null ? [] : [viewed]).map((m) => ({
      queryKey: attentionKey(m.environmentId, m.project.project.projectId),
      queryFn: () => api.attention(m.project.project.projectId, m.environmentId),
    })),
    combine: (results) => ({ pending: results.some((r) => r.isPending), lists: results.map((r) => r.data ?? []) }),
  })

  const listed = useQueries({
    queries: (viewed === null ? [] : [viewed]).map((m) => ({
      queryKey: issuesKey(m.environmentId, m.project.project.projectId),
      queryFn: () => api.issues(m.project.project.projectId, m.environmentId),
    })),
    combine: (results) => ({ pending: results.some((r) => r.isPending), list: results[0]?.data ?? [] }),
  })

  const loading = asks.pending || listed.pending

  return useMemo(() => {
    const attention = asks.lists.flat()

    const issues =
      viewed === null
        ? []
        : mergeIssues(
            listed.list,
            updates.filter(
              (u) => u.environmentId === viewed.environmentId && u.projectId === viewed.project.project.projectId,
            ),
          ).map((issue) => ({ ...issue, environmentId: viewed.environmentId }))

    const all = agentCards(projectRows(group ?? undefined), issues)

    const here = ({ session: { session } }: AgentCard) =>
      session.environmentId === viewed?.environmentId && session.projectId === viewed.project.project.projectId

    const cards = { active: all.active.filter(here), finished: all.finished.filter(here) }

    return { loading, attention, issues, cards, focus: focusOf(cards, issues, attention) }
  }, [group, viewed, updates, loading, asks.lists, listed.list])
}

export const useProjectGroupData = (place: ProjectPlace | null): ProjectData => {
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

export type { OpenAsk }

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
      gcTime: Number.POSITIVE_INFINITY,
    })),
    combine: (results) => ({
      loading: results.some((r) => r.isPending),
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
      notify.done(message === undefined ? "Request dismissed" : "Reply sent")
      void queryClient.invalidateQueries({ queryKey: attentionKey(item.environmentId, item.projectId) })
    },
    onError: (error) => {
      notify.failed("Couldn't send", error)
    },
  })
}
