import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useApp, useLive } from "@vibest/app-api/context"
import { cardOf, useDisconnected, useGroup } from "@vibest/app-api/project-data"
import { issueKey, issuesKey } from "@vibest/app-api/queries"
import { githubPull } from "@vibest/state/github-pull"
import { artifactRelPath, isHttpUrl } from "@vibest/state/panel-data"
import { ISSUE_ORDER, issueLabel, type VibestIssueStatus } from "@vibest/state/project-focus"
import { sameSession } from "@vibest/state/vibest-model"
import { useNavigation, useRouter } from "expo-router"
import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"

import { AgentRow } from "../agent-row.tsx"
import { thingForFile, type ThingId } from "../icons.ts"
import { StatusDot, ThingTile, TILE_SM } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { useNow } from "../now.ts"
import { useRefresh } from "../refresh.ts"
import { newAgentHref } from "../routes.ts"
import { Sheet } from "../sheet.tsx"
import {
  EmptyState,
  ICON_ROW_INSET,
  ListRow,
  MARK_ROW_INSET,
  RowIcon,
  RowMark,
  Screen,
  Section,
  StaleBanner,
  tap,
  Title,
} from "../ui.tsx"
import { useLineText } from "../use-home.ts"
import { ISSUE_TONE } from "./project.tsx"

const artifactThing = (reference: string): ThingId => {
  const rel = artifactRelPath(reference)

  if (rel !== null) return thingForFile(rel)

  if (githubPull(reference) !== null) return "pull-request-open"

  return isHttpUrl(reference) ? "page" : thingForFile(reference)
}

function StatusMark({ status }: { status: VibestIssueStatus }) {
  return (
    <View style={styles.dot}>
      <StatusDot size={10} tone={ISSUE_TONE[status]} />
    </View>
  )
}

export function IssueScreen({
  projectId,
  environmentId,
  issueId,
}: {
  projectId: string
  environmentId: string
  issueId: string
}) {
  const { api, notify } = useApp()
  const navigation = useNavigation()
  const router = useRouter()
  const queryClient = useQueryClient()
  const found = useGroup(projectId, environmentId)
  const local = useLive((s) => s.localEnvironmentId)
  const away = useDisconnected(environmentId)
  const refresh = useRefresh("attention", "issues", "issue")
  const now = useNow()
  const textOf = useLineText()
  const [choosing, setChoosing] = useState(false)
  const updated = useLive((s) => s.issues.find((i) => i.environmentId === environmentId && i.issueId === issueId))

  const detail = useQuery({
    queryKey: issueKey(environmentId, issueId),
    queryFn: () => api.issue(issueId, projectId, environmentId),
    refetchOnMount: "always",
  })

  const change = useMutation({
    mutationFn: (next: VibestIssueStatus) => api.setIssueStatus({ issueId, projectId, environmentId, status: next }),
    onSuccess: (_, next) => {
      notify.done(`Moved to ${issueLabel(next)}`)
      void queryClient.invalidateQueries({ queryKey: issueKey(environmentId, issueId) })
      void queryClient.invalidateQueries({ queryKey: issuesKey(environmentId, projectId) })
    },
    onError: (error) => notify.failed("Couldn't change the issue", error),
  })

  const number = detail.data?.issue.number

  useEffect(() => {
    if (number !== undefined) navigation.setOptions({ title: `I-${number}` })
  }, [navigation, number])

  if (detail.data === undefined) {
    return (
      <Screen>
        <StaleBanner environmentId={environmentId} />
        <Nothing
          computers={[environmentId]}
          icon="circle-check"
          loading={detail.isPending}
          missing={away}
          what="This issue"
        >
          <EmptyState icon="circle-check" text="It isn't here." title="No issue here" />
        </Nothing>
      </Screen>
    )
  }

  const listed = detail.data.issue
  const issue = updated && updated.updatedAt > listed.updatedAt ? updated : listed

  const agents = detail.data.sessions.map(
    (session) =>
      found?.group.sessions.find((each) => sameSession(each.session, session)) ??
      cardOf(session, session.environmentId === local, [issue]).session,
  )

  return (
    <Screen onRefresh={refresh}>
      <StaleBanner environmentId={environmentId} />
      <Title>{issue.title}</Title>
      <Section>
        <ListRow
          detail={issueLabel(issue.status)}
          disabled={away || change.isPending}
          label={`Status: ${issueLabel(issue.status)}`}
          onPress={() => setChoosing(true)}
          testID="issue-status"
          title="Status"
          trailing={<StatusMark status={issue.status} />}
        />
      </Section>
      <Section
        footer={agents.length === 0 ? "No agent works on this issue." : undefined}
        inset={MARK_ROW_INSET}
        title="Agents"
      >
        {agents.map((session) => (
          <AgentRow
            key={session.session.sessionId}
            line={{ session, text: textOf(session), place: "", helpers: 0 }}
            now={now}
            place={false}
          />
        ))}
        {issue.status === "done" || issue.status === "canceled" ? null : (
          <ListRow
            disabled={away}
            leading={<RowIcon name="plus" />}
            onPress={() => router.push(newAgentHref({ environmentId, projectId }, issueId))}
            testID="start-on-issue"
            title="Start an agent"
          />
        )}
      </Section>
      {issue.artifacts.length === 0 ? null : (
        <Section inset={ICON_ROW_INSET} title="Files">
          {issue.artifacts.map((artifact) => (
            <ListRow
              key={artifact}
              leading={
                <RowMark>
                  <ThingTile id={artifactThing(artifact)} size={TILE_SM} />
                </RowMark>
              }
              testID={`issue-link-${artifact}`}
              title={artifact}
            />
          ))}
        </Section>
      )}
      <Sheet onClose={() => setChoosing(false)} open={choosing} title="Status">
        <Section inset={ICON_ROW_INSET}>
          {ISSUE_ORDER.map((each) => (
            <ListRow
              checked={each === issue.status}
              key={each}
              leading={<StatusMark status={each} />}
              onPress={() => {
                tap()
                setChoosing(false)

                if (each !== issue.status) change.mutate(each)
              }}
              testID={`status-${each}`}
              title={issueLabel(each)}
            />
          ))}
        </Section>
      </Sheet>
    </Screen>
  )
}

const styles = StyleSheet.create({ dot: { width: 28, alignItems: "center" } })
