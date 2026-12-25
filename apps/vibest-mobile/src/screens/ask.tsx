import { useDisconnected, useGroup, useOpenAttention } from "@vibest/app-api/project-data"
import type { OpenAsk } from "@vibest/state/project-focus"
import { useRouter } from "expo-router"
import { useState } from "react"
import { StyleSheet, View } from "react-native"

import { AskForm } from "../attention-form.tsx"
import { ICONS } from "../icon.tsx"
import { HarnessIcon, ProjectMark } from "../marks.tsx"
import { agentHref } from "../routes.ts"
import { space, useTheme } from "../theme.ts"
import { Button, EmptyState, Loading, RowPress, Screen, Section, StaleBanner, Txt } from "../ui.tsx"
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
          <Txt kind="subhead" numberOfLines={1} style={styles.strong}>
            {title}
          </Txt>
          <Txt color={theme.mutedForeground} kind="footnote" numberOfLines={1}>
            {placeOf(item).split(" · ").slice(1).join(" · ")}
          </Txt>
        </View>
        <Txt color={theme.mutedForeground} kind="subhead">
          Conversation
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
  const { open, loading } = useOpenAttention()
  const place = useGroup(projectId, environmentId)
  const away = useDisconnected(environmentId)
  const item = open.find(({ ask }) => ask.attentionId === attentionId && ask.environmentId === environmentId)
  const [answered, setAnswered] = useState(false)

  if (item === undefined) {
    return (
      <Screen>
        <StaleBanner environmentId={environmentId} />
        {(loading || place === null) && !away ? (
          <Loading />
        ) : (
          <EmptyState
            icon={ICONS.answered}
            text={answered ? undefined : "It was answered on another device, or the agent took it back."}
            title={answered ? "Answer sent" : "Already answered"}
          >
            <Button kind="secondary" onPress={() => router.back()}>
              Close
            </Button>
          </EmptyState>
        )}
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
        onSent={() => {
          setAnswered(true)
          router.back()
        }}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  head: { gap: space.lg },
  from: { flexDirection: "row", alignItems: "center", gap: space.sm },
  text: { flex: 1 },
  strong: { fontWeight: "600" },
})
