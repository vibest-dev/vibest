import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useApp, useLive } from "@vibest/app-api/context"
import { cardOf, useGroup, useProjectData } from "@vibest/app-api/project-data"
import { issueKey, issuesKey } from "@vibest/app-api/queries"
import { ISSUE_ORDER, issueLabel, type VibestIssueStatus } from "@vibest/state/project-focus"
import { shownStatus, statusLabel } from "@vibest/state/vibest-model"
import { useNavigation, useRouter } from "expo-router"
import { useEffect } from "react"

import { agentHref } from "../routes.ts"
import { Body, Card, Ghost, Muted, Row, Screen, StaleBanner, Status, Title } from "../ui.tsx"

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
        <Title>Not found</Title>
      </Screen>
    )
  }

  if (detail.isPending) {
    return (
      <Screen>
        <Muted>Loading…</Muted>
      </Screen>
    )
  }

  if (detail.isError || detail.data === undefined) {
    return (
      <Screen>
        <Title>Not found</Title>
        <Muted>This issue doesn't exist on this machine.</Muted>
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
      <Muted>{issueLabel(issue.status)}</Muted>
      <Row>
        {ISSUE_ORDER.map((each) => (
          <Ghost disabled={status.isPending || each === issue.status} key={each} onPress={() => status.mutate(each)}>
            {issueLabel(each)}
          </Ghost>
        ))}
      </Row>
      <Muted>Agents</Muted>
      {linked.length === 0 ? <Muted>No agent works on this issue.</Muted> : null}
      {linked.map((card) => (
        <Card
          key={card.session.session.sessionId}
          label={card.session.session.title}
          onPress={() =>
            router.push(
              agentHref(
                card.session.session.environmentId,
                card.session.session.projectId,
                card.session.session.sessionId,
              ),
            )
          }
        >
          <Row>
            <Body>{card.session.session.title}</Body>
            <Status tone={shownStatus(card.session)}>{statusLabel(shownStatus(card.session))}</Status>
          </Row>
        </Card>
      ))}
      <Muted>Artifacts</Muted>
      {issue.artifacts.length === 0 ? <Muted>No artifacts yet.</Muted> : null}
      {issue.artifacts.map((artifact) => (
        <Card key={artifact}>
          <Body>{artifact}</Body>
        </Card>
      ))}
    </Screen>
  )
}
