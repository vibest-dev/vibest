import { count, duration, type Line, type Row } from "@vibest/app-api/rows"
import type { Item } from "@vibest/app-api/turns"
import { memo } from "react"
import { StyleSheet, View } from "react-native"

import { Icon } from "../icon.tsx"
import { StatusDot } from "../marks.tsx"
import { useNow } from "../now.ts"
import { READABLE_WIDTH, space, useTheme } from "../theme.ts"
import { Button, Txt } from "../ui.tsx"
import { useChatPlace } from "./context.ts"
import { CopyButton } from "./copy.tsx"
import { SECOND } from "./elapsed.tsx"
import { FilesRow } from "./files.tsx"
import { Markdown } from "./markdown.tsx"
import { Message } from "./message.tsx"
import { PicturesRow } from "./picture.tsx"
import { Fold, StepRow, Still } from "./step.tsx"

function Thought() {
  return (
    <Still icon="lightbulb" label="Thought">
      Thought
    </Still>
  )
}

function Note({ text }: { text: string }) {
  const theme = useTheme()

  return (
    <View style={styles.note}>
      <View style={[styles.rule, { backgroundColor: theme.separator }]} />
      <Txt color={theme.mutedForeground} style={styles.noteText}>
        {text}
      </Txt>
      <View style={[styles.rule, { backgroundColor: theme.separator }]} />
    </View>
  )
}

function ItemView({ item }: { item: Item }) {
  switch (item.type) {
    case "message":
      return <Message said={item} />
    case "files":
      return <FilesRow files={item.files} mine={item.mine} />
    case "step":
      return <StepRow step={item} />
    case "text":
      return (
        <View style={styles.text}>
          <Markdown text={item.text} />
        </View>
      )
    case "thought":
      return <Thought />
    case "note":
      return <Note text={item.text} />
  }
}

function Failed({ why }: { why: string }) {
  const theme = useTheme()
  const { text, fill } = theme.tones.error

  return (
    <View accessibilityRole="alert" style={[styles.failed, { backgroundColor: fill }]}>
      <Icon color={text} name="warning" size={20} />
      <View style={styles.failedText}>
        <Txt kind="label">Stopped with an error</Txt>
        <Txt selectable>{why}</Txt>
      </View>
    </View>
  )
}

function Ended({ line }: { line: Extract<Line, { readonly type: "ended" }> }) {
  const { failed } = line.result
  const words = [line.took, failed === 0 ? null : `${count(failed, "command")} failed`].filter(Boolean).join(" · ")

  return (
    <View style={styles.ended}>
      <Txt kind="small" style={styles.endedText}>
        {words}
      </Txt>
      {line.answer === null ? null : <CopyButton label="Copy answer" text={line.answer} />}
    </View>
  )
}

const PUBLISH = "Commit, push and open a pull request"

function Publish() {
  const { say } = useChatPlace()

  return (
    <View style={styles.publish}>
      <Button disabled={say === null} icon="git-branch" kind="secondary" onPress={() => say?.(PUBLISH)} small>
        {PUBLISH}
      </Button>
    </View>
  )
}

function Now({ since, work }: Pick<Extract<Line, { readonly type: "now" }>, "since" | "work">) {
  const theme = useTheme()
  const now = useNow(SECOND, since !== null)
  const verb = work.type === "thinking" ? "Thinking" : "Working"
  const elapsed = since === null ? null : duration(now - since)
  const step = work.type === "step" ? work.title : null
  const words = [verb, elapsed, step].filter((part) => part !== null).join(" · ")
  const label = step === null ? verb : `${verb}, ${step}`

  return (
    <View accessibilityLabel={label} accessible style={styles.now}>
      <StatusDot tone="working" />
      <Txt color={theme.mutedForeground} numberOfLines={1} style={styles.nowText}>
        {words}
      </Txt>
    </View>
  )
}

function GroupLine({ row, title, looks }: { row: Row; title: string; looks: boolean }) {
  const { open, toggle } = useChatPlace()

  return (
    <Fold icon={looks ? "search" : "clock"} label={title} onPress={() => toggle(row.key)} open={open.has(row.key)}>
      {title}
    </Fold>
  )
}

function Worked({ row, line }: { row: Row; line: Extract<Line, { readonly type: "worked" }> }) {
  return (
    <GroupLine
      looks={false}
      row={row}
      title={[line.went, line.answers === "" ? line.steps : line.answers].filter((part) => part !== null).join(" · ")}
    />
  )
}

function LineView({ row }: { row: Row }) {
  const { line } = row

  switch (line.type) {
    case "item":
      return <ItemView item={line.item} />
    case "group":
      return <GroupLine looks={line.looks} row={row} title={line.title} />
    case "worked":
      return <Worked line={line} row={row} />
    case "pictures":
      return <PicturesRow files={line.files} folds={line.folds} />
    case "failed":
      return <Failed why={line.why} />
    case "ended":
      return <Ended line={line} />
    case "publish":
      return <Publish />
    case "now":
      return <Now since={line.since} work={line.work} />
  }
}

export const RowView = memo(function RowView({ row }: { row: Row }) {
  return (
    <View style={styles.row}>
      <LineView row={row} />
    </View>
  )
})

const styles = StyleSheet.create({
  row: { width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center", paddingHorizontal: space.lg },
  text: { paddingVertical: space.sm },
  note: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.lg },
  noteText: { flexShrink: 1, textAlign: "center" },
  rule: { flex: 1, height: StyleSheet.hairlineWidth, minWidth: space.lg },
  failed: {
    flexDirection: "row",
    gap: space.md,
    borderRadius: 16,
    borderCurve: "continuous",
    padding: 14,
    marginVertical: space.sm,
  },
  failedText: { flex: 1, gap: 2 },
  ended: { flexDirection: "row", alignItems: "center", minHeight: 44, marginRight: -13 },
  endedText: { flex: 1, fontVariant: ["tabular-nums"] },
  pressed: { opacity: 0.55 },
  publish: { alignItems: "flex-start", paddingVertical: space.sm },
  now: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44 },
  nowText: { flexShrink: 1, fontVariant: ["tabular-nums"] },
})
