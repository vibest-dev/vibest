import { useDisconnected, useGroup, useOpenAttention, useResolve } from "@vibest/app-api/project-data"
import type { OpenAsk } from "@vibest/state/project-focus"
import { useRouter } from "expo-router"
import { StyleSheet, View } from "react-native"

import { AskForm } from "../attention-form.tsx"
import { ICONS } from "../icon.tsx"
import { HarnessIcon, ProjectMark } from "../marks.tsx"
import { Nothing } from "../nothing.tsx"
import { agentHref } from "../routes.ts"
import { space, useTheme } from "../theme.ts"
import { Button, EmptyState, RowPress, Screen, Section, StaleBanner, Txt } from "../ui.tsx"
import { askerOf, placeOf } from "./attention.tsx"

function From({ item }: { item: OpenAsk }) {
  const theme = useTheme()
  const router = useRouter()
  const asker = askerOf(item)

  if (asker === undefined) {
    return (
      <View style={styles.from}>
        <ProjectMark name={item.group.label} size={30} />
        <Txt color={theme.mutedForeground} kind="subhead">
          {item.group.label}
        </Txt>
      </View>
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
        <From item={item} />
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
})
