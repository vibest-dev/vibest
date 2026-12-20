import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useApp, useLive } from "@vibest/app-api/context"
import { cardOf, useGroup, useProjectData } from "@vibest/app-api/project-data"
import { issueKey, issuesKey } from "@vibest/app-api/queries"
import { ISSUE_ORDER, issueLabel, type VibestIssueStatus } from "@vibest/state/project-focus"
import { shownStatus, statusLabel } from "@vibest/state/vibest-model"
import { useNavigation, useRouter } from "expo-router"
import { useEffect } from "react"

import { agentHref } from "../routes.ts"
import { ListRow, Note, Screen, Section, StaleBanner, Status, tap, Title } from "../ui.tsx"

export function IssueScreen({
  projectId,
  environmentId,
  issueId,
}: {
  projectId: string
  environmentId: string
  issueId: string
}) {
  const { api } = useApp()
  const router = useRouter()
  const navigation = useNavigation()
  const queryClient = useQueryClient()
  const found = useGroup(projectId, environmentId)
  const local = useLive((s) => s.localEnvironmentId)
  const { cards } = useProjectData(found)
  const updated = useLive((s) => s.issues.find((i) => i.environmentId === environmentId && i.issueId === issueId))

  const detail = useQuery({
    queryKey: issueKey(environmentId, issueId),
    queryFn: () => api.issue(issueId, projectId, environmentId),
    enabled: found !== null,
    staleTime: 0,
    refetchOnMount: "always",
  })

  const status = useMutation({
    mutationFn: (next: VibestIssueStatus) => api.setIssueStatus({ issueId, projectId, environmentId, status: next }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: issueKey(environmentId, issueId) })
      void queryClient.invalidateQueries({ queryKey: issuesKey(environmentId, projectId) })
    },
  })

  const number = detail.data?.issue.number

  useEffect(() => {
    if (number !== undefined) navigation.setOptions({ title: `I-${number}` })
  }, [navigation, number])

  if (!found) {
    return (
      <Screen>
        <StaleBanner />
        <Note>Not found</Note>
      </Screen>
    )
  }

  if (detail.isPending) {
    return (
      <Screen>
        <Note>Loading…</Note>
      </Screen>
    )
  }

  if (detail.isError || detail.data === undefined) {
    return (
      <Screen>
        <Note>This issue doesn't exist on this machine.</Note>
      </Screen>
    )
  }

  const listed = detail.data.issue
  const issue = updated && updated.updatedAt > listed.updatedAt ? updated : listed

  const listedCards = [...cards.active, ...cards.finished].filter((card) =>
    card.issues.some((i) => i.issueId === issueId),
  )

  const stopped = detail.data.sessions
    .filter(
      (s) =>
        !listedCards.some(
          (c) => c.session.session.sessionId === s.sessionId && c.session.session.environmentId === s.environmentId,
        ),
    )
    .map((s) => cardOf(s, s.environmentId === local, [issue]))

  const linked = [...listedCards, ...stopped]

  return (
    <Screen>
      <StaleBanner />
      <Title>{issue.title}</Title>
      <Section title="Status">
        {ISSUE_ORDER.map((each) => (
          <ListRow
            checked={each === issue.status}
            disabled={status.isPending || each === issue.status}
            key={each}
            onPress={() => {
              tap()
              status.mutate(each)
            }}
            title={issueLabel(each)}
          />
        ))}
      </Section>
      <Section footer={linked.length === 0 ? "No agent works on this issue." : undefined} title="Agents">
        {linked.map((card) => (
          <ListRow
            chevron
            key={card.session.session.sessionId}
            onPress={() =>
              router.push(
                agentHref(
                  card.session.session.environmentId,
                  card.session.session.projectId,
                  card.session.session.sessionId,
                ),
              )
            }
            title={card.session.session.title}
            trailing={<Status tone={shownStatus(card.session)}>{statusLabel(shownStatus(card.session))}</Status>}
          />
        ))}
      </Section>
      <Section footer={issue.artifacts.length === 0 ? "No artifacts yet." : undefined} title="Artifacts">
        {issue.artifacts.map((artifact) => (
          <ListRow key={artifact} title={artifact} />
        ))}
      </Section>
    </Screen>
  )
}
