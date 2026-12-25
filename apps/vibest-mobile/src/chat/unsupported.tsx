import type { SessionDetail } from "@vibest/app-api/api"
import { useLive } from "@vibest/app-api/context"
import { ScrollView, StyleSheet, View } from "react-native"

import { ICONS } from "../icon.tsx"
import { READABLE_WIDTH, space } from "../theme.ts"
import { EmptyState, Note, Section } from "../ui.tsx"
import { Markdown } from "./markdown.tsx"

const useLatestReply = (detail: SessionDetail): string | null => {
  const { sessionId, environmentId, execution } = detail.session

  const live = useLive((state) =>
    state.replies.findLast((reply) => reply.sessionId === sessionId && reply.environmentId === environmentId),
  )

  if (live !== undefined && (detail.reply?.endedAt ?? 0) < live.reply.created) return live.reply.reply

  return detail.reply?.text ?? (execution?.summary.trim() || null)
}

function Words({ title, text }: { title: string; text: string }) {
  return (
    <Section title={title}>
      <View style={styles.words}>
        <Markdown text={text} />
      </View>
    </Section>
  )
}

export function Unsupported({
  why,
  detail,
  top,
  bottom,
}: {
  why: string
  detail: SessionDetail
  top: number
  bottom: number
}) {
  const reply = useLatestReply(detail)
  const task = detail.session.task?.trim() ?? ""

  return (
    <ScrollView
      contentContainerStyle={[styles.page, { paddingTop: top, paddingBottom: bottom }]}
      keyboardShouldPersistTaps="handled"
    >
      <EmptyState icon={ICONS.conversation} text={why} title="This conversation cannot be shown" />
      {task === "" ? null : <Words text={task} title="Task" />}
      {reply === null ? <Note>No reply yet.</Note> : <Words text={reply} title="Latest reply" />}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  page: { width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center", paddingHorizontal: space.lg, gap: space.lg },
  words: { paddingHorizontal: space.lg, paddingVertical: space.md },
})
