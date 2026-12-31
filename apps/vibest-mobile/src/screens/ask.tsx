import {
  type PlacedIssue,
  useDisconnected,
  useGroup,
  useOpenAttention,
  useProjectGroupData,
  useResolve,
} from "@vibest/app-api/project-data"
import { issueLabel, type OpenAsk } from "@vibest/state/project-focus"
import { fullName } from "@vibest/state/project-groups"
import { useRouter } from "expo-router"
import { StyleSheet, View } from "react-native"

import { AskForm } from "../attention-form.tsx"
import { HarnessIcon, ProjectMark, ThingTile, TILE_SM } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { agentHref, issueHref } from "../routes.ts"
import { space, useTheme } from "../theme.ts"
import { Button, EmptyState, ListRow, RowPress, Screen, Section, StaleBanner, Txt } from "../ui.tsx"
import { useHome } from "../use-home.ts"
import { askerOf, placeOf } from "./attention.tsx"
import { ISSUE_TONE } from "./project.tsx"

const ASK_ROW_INSET = space.lg + 30 + space.md

function IssueRow({ issue }: { issue: PlacedIssue }) {
  const theme = useTheme()
  const router = useRouter()

  return (
    <ListRow
      chevron
      label={`Open I-${issue.number} ${issue.title}`}
      leading={
        <View style={styles.slot}>
          <ThingTile id="issue" size={TILE_SM} />
        </View>
      }
      onPress={() => router.push(issueHref(issue.environmentId, issue.projectId, issue.issueId))}
      subtitle={`I-${issue.number}`}
      testID="ask-issue"
      title={issue.title}
      trailing={
        <Txt color={theme.tones[ISSUE_TONE[issue.status]].text} kind="small" numberOfLines={1}>
          {issueLabel(issue.status)}
        </Txt>
      }
    />
  )
}

function From({ item, issue }: { item: OpenAsk; issue: PlacedIssue | undefined }) {
  const theme = useTheme()
  const router = useRouter()
  const { askers } = useHome()
  const asker = askerOf(item, askers)

  const about = issue === undefined ? null : <IssueRow issue={issue} />

  if (asker === undefined) {
    return (
      <>
        <View style={styles.from}>
          <View style={styles.slot}>
            <ProjectMark name={item.group.label} size={TILE_SM} />
          </View>
          <Txt kind="small">{fullName(item.group)}</Txt>
        </View>
        {about === null ? null : <Section inset={ASK_ROW_INSET}>{about}</Section>}
      </>
    )
  }

  const { environmentId, projectId, sessionId, title, harness } = asker

  return (
    <Section inset={ASK_ROW_INSET}>
      <RowPress
        label={`Open ${title}`}
        onPress={() => router.push(agentHref(environmentId, projectId, sessionId))}
        testID="ask-agent"
      >
        <View style={styles.slot}>
          <HarnessIcon harness={harness} size={TILE_SM} />
        </View>
        <View style={styles.text}>
          <Txt numberOfLines={1}>{title}</Txt>
          <Txt kind="small" numberOfLines={1}>
            {placeOf(item)}
          </Txt>
        </View>
        <Txt color={theme.mutedForeground} kind="label">
          Open session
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
          icon="attention"
          loading={resolve.isPending || pending.includes(environmentId) || place === null}
          missing={away && resolve.isIdle}
          what="This request"
        >
          <EmptyState
            icon="circle-check"
            text={resolve.isSuccess ? undefined : "It was answered somewhere else, or the agent took it back."}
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
  slot: { width: 30, alignItems: "center", justifyContent: "center" },
  text: { flex: 1 },
})
