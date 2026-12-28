import {
  type PlacedIssue,
  useDisconnected,
  useGroup,
  useOpenAttention,
  useProjectGroupData,
  useResolve,
} from "@vibest/app-api/project-data"
import type { OpenAsk } from "@vibest/state/project-focus"
import { fullName } from "@vibest/state/project-groups"
import { useRouter } from "expo-router"
import { StyleSheet, View } from "react-native"

import { AskForm } from "../attention-form.tsx"
import { ICONS } from "../icon.tsx"
import { HarnessIcon, ProjectMark, StatusDot } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { agentHref, issueHref } from "../routes.ts"
import { space, useTheme } from "../theme.ts"
import { Button, EmptyState, ListRow, RowPress, Screen, Section, StaleBanner, Txt } from "../ui.tsx"
import { askerOf, placeOf } from "./attention.tsx"
import { ISSUE_TONE } from "./project.tsx"

function IssueRow({ issue }: { issue: PlacedIssue }) {
  const router = useRouter()

  return (
    <ListRow
      chevron
      label={`Open I-${issue.number} ${issue.title}`}
      leading={
        <View style={styles.dot}>
          <StatusDot size={10} tone={ISSUE_TONE[issue.status]} />
        </View>
      }
      onPress={() => router.push(issueHref(issue.environmentId, issue.projectId, issue.issueId))}
      subtitle={`I-${issue.number}`}
      testID="ask-issue"
      title={issue.title}
    />
  )
}

function From({ item, issue }: { item: OpenAsk; issue: PlacedIssue | undefined }) {
  const theme = useTheme()
  const router = useRouter()
  const asker = askerOf(item)

  const about = issue === undefined ? null : <IssueRow issue={issue} />

  if (asker === undefined) {
    return (
      <>
        <View style={styles.from}>
          <ProjectMark name={item.group.label} size={30} />
          <Txt color={theme.mutedForeground} kind="subhead">
            {fullName(item.group)}
          </Txt>
        </View>
        {about === null ? null : <Section>{about}</Section>}
      </>
    )
  }

  const { environmentId, projectId, sessionId, title, harness } = asker.session

  return (
    <Section>
      <RowPress
        label={`Open ${title}`}
        onPress={() => router.push(agentHref(environmentId, projectId, sessionId))}
        testID="ask-agent"
      >
        <HarnessIcon harness={harness} size={30} />
        <View style={styles.text}>
          <Txt numberOfLines={1}>{title}</Txt>
          <Txt color={theme.mutedForeground} kind="footnote" numberOfLines={1}>
            {placeOf(item)}
          </Txt>
        </View>
        <Txt color={theme.mutedForeground} kind="subhead">
          Open chat
        </Txt>
      </RowPress>
      {about}
    </Section>
  )
}

export function AskScreen({
  environmentId,
  projectId,
  attentionId,
}: {
  environmentId: string
  projectId: string
  attentionId: string
}) {
  const router = useRouter()
  const { open, pending } = useOpenAttention()
  const place = useGroup(projectId, environmentId)
  const { issues } = useProjectGroupData(place)
  const away = useDisconnected(environmentId)
  const item = open.find(({ ask }) => ask.attentionId === attentionId && ask.environmentId === environmentId)
  const resolve = useResolve()

  if (item === undefined) {
    return (
      <Screen>
        <StaleBanner environmentId={environmentId} />
        <Nothing
          computers={[environmentId]}
          icon={ICONS.attention}
          loading={resolve.isPending || pending.includes(environmentId) || place === null}
          missing={away && resolve.isIdle}
          what="This request"
        >
          <EmptyState
            icon={ICONS.answered}
            text={resolve.isSuccess ? undefined : "It was answered on another device, or the agent took it back."}
            title={resolve.isSuccess ? "Answer sent" : "Already answered"}
          >
            <Button kind="secondary" onPress={() => router.back()}>
              Close
            </Button>
          </EmptyState>
        </Nothing>
      </Screen>
    )
  }

  return (
    <Screen form>
      <StaleBanner environmentId={environmentId} />
      <View style={styles.head}>
        <Txt accessibilityRole="header" kind="title">
          {item.ask.summary}
        </Txt>
        <From
          issue={issues.find((each) => each.issueId === item.ask.issueId && each.environmentId === environmentId)}
          item={item}
        />
      </View>
      <AskForm
        item={item.ask}
        onSend={(message) => resolve.mutate({ item: item.ask, message }, { onSuccess: () => router.back() })}
        sent={resolve.isPending || resolve.isSuccess}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  head: { gap: space.lg },
  from: { flexDirection: "row", alignItems: "center", gap: space.sm },
  text: { flex: 1 },
  dot: { width: 30, alignItems: "center" },
})
