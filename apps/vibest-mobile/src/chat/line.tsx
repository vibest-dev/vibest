import { count, type Line, type Row } from "@vibest/app-api/rows"
import type { Item, TurnResult } from "@vibest/app-api/turns"
import { useRouter } from "expo-router"
import { memo } from "react"
import { Pressable, StyleSheet, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { StatusDot } from "../marks.tsx"
import { IOS } from "../platform.ts"
import { changesHref } from "../routes.ts"
import { READABLE_WIDTH, space, useTheme } from "../theme.ts"
import { Button, tap, Txt } from "../ui.tsx"
import { useChatPlace } from "./context.ts"
import { CopyButton } from "./copy.tsx"
import { Elapsed } from "./elapsed.tsx"
import { FilesRow } from "./files.tsx"
import { Markdown } from "./markdown.tsx"
import { Message } from "./message.tsx"
import { Spinner } from "./spinner.tsx"
import { Fold, PartBody, StepRow, useAnswers } from "./step.tsx"

function Thought({ item, latest }: { item: Extract<Item, { readonly type: "thought" }>; latest: boolean }) {
  const theme = useTheme()
  const { open, toggle } = useChatPlace()
  const title = latest ? "Thinking…" : "Thought"

  if (item.ref === null)
    return (
      <View style={styles.quiet}>
        <Icon color={theme.mutedForeground} name={ICONS.thought} size={16} />
        <Txt color={theme.mutedForeground} kind="subhead">
          {title}
        </Txt>
      </View>
    )

  const opened = open.has(item.id)

  return (
    <View>
      <Fold icon={ICONS.thought} label={title} onPress={() => toggle(item.id)} open={opened}>
        {title}
      </Fold>
      {opened ? <PartBody partRef={item.ref} title="Thought" version="thought" /> : null}
    </View>
  )
}

function Note({ text }: { text: string }) {
  const theme = useTheme()

  return (
    <View style={styles.note}>
      <View style={[styles.rule, { backgroundColor: theme.separator }]} />
      <Txt color={theme.mutedForeground} kind="footnote" style={styles.noteText}>
        {text}
      </Txt>
      <View style={[styles.rule, { backgroundColor: theme.separator }]} />
    </View>
  )
}

function ItemView({ item, latest, inside }: { item: Item; latest: boolean; inside: boolean }) {
  switch (item.type) {
    case "message":
      return <Message said={item} />
    case "files":
      return <FilesRow files={item.files} mine={item.mine} />
    case "step":
      return <StepRow inside={inside} step={item} />
    case "text":
      return (
        <View style={styles.text}>
          <Markdown text={item.text} />
        </View>
      )
    case "thought":
      return <Thought item={item} latest={latest} />
    case "note":
      return <Note text={item.text} />
  }
}

function Failed({ why }: { why: string }) {
  const theme = useTheme()
  const { text, fill } = theme.tones.error

  return (
    <View accessibilityRole="alert" style={[styles.failed, { backgroundColor: fill }]}>
      <Icon color={text} name={ICONS.error} size={20} />
      <View style={styles.failedText}>
        <Txt kind="subhead" style={styles.strong}>
          Stopped with an error
        </Txt>
        <Txt kind="subhead" selectable>
          {why}
        </Txt>
      </View>
    </View>
  )
}

const resultText = ({ files, added, removed, commands, failed }: TurnResult) =>
  [
    files === 0 ? "" : `${count(files, "file")} +${added} −${removed}`,
    commands === 0 ? "" : `${count(commands, "command")}${failed === 0 ? "" : `, ${failed} failed`}`,
  ].filter(Boolean)

function Ended({ line }: { line: Extract<Line, { readonly type: "ended" }> }) {
  const theme = useTheme()
  const router = useRouter()
  const { environmentId, sessionId } = useChatPlace()
  const words = [line.took, ...resultText(line.result)].filter(Boolean).join(" · ")

  return (
    <View style={styles.ended}>
      {line.result.files === 0 ? (
        <Txt color={theme.mutedForeground} kind="footnote" style={styles.endedText}>
          {words}
        </Txt>
      ) : (
        <Pressable
          accessibilityHint="Shows all changes"
          accessibilityLabel={words}
          accessibilityRole="button"
          android_ripple={{ color: theme.pressed }}
          onPress={() => {
            tap()
            router.push(changesHref(environmentId, sessionId))
          }}
          style={({ pressed }) => [styles.changes, pressed && IOS ? styles.pressed : null]}
        >
          <Txt color={theme.mutedForeground} kind="footnote" style={styles.changesText}>
            {words}
          </Txt>
          <Icon color={theme.faint} name={ICONS.chevron} size={13} />
        </Pressable>
      )}
      {line.answer === null ? null : <CopyButton label="Copy answer" text={line.answer} />}
    </View>
  )
}

const PUBLISH = "Commit, push and open a pull request"

function Publish() {
  const { say } = useChatPlace()

  return (
    <View style={styles.publish}>
      <Button disabled={say === null} icon={ICONS.branch} kind="secondary" onPress={() => say?.(PUBLISH)} small>
        {PUBLISH}
      </Button>
    </View>
  )
}

function Now({ since }: { since: number | null }) {
  const theme = useTheme()

  return (
    <View accessibilityLabel="Working" accessible style={styles.now}>
      <StatusDot tone="working" />
      <Txt color={theme.mutedForeground} kind="subhead">
        Working
      </Txt>
      {since === null ? null : <Elapsed color={theme.mutedForeground} since={since} />}
    </View>
  )
}

function GroupLine({ row, title, running }: { row: Row; title: string; running: boolean }) {
  const { open, toggle } = useChatPlace()

  return (
    <Fold
      icon={row.line.type === "worked" ? ICONS.waiting : ICONS.search}
      label={title}
      onPress={() => toggle(row.key)}
      open={open.has(row.key)}
      trailing={running ? <Spinner /> : null}
    >
      {title}
    </Fold>
  )
}

function Worked({ row, line }: { row: Row; line: Extract<Line, { readonly type: "worked" }> }) {
  const answers = useAnswers(line.asked)

  return (
    <GroupLine
      row={row}
      running={false}
      title={[line.went, answers === "" ? line.steps : answers].filter((part) => part !== null).join(" · ")}
    />
  )
}

function LineView({ row }: { row: Row }) {
  const { line } = row

  switch (line.type) {
    case "item":
      return <ItemView inside={row.inside} item={line.item} latest={line.latest} />
    case "group":
      return <GroupLine row={row} running={line.running} title={line.title} />
    case "worked":
      return <Worked line={line} row={row} />
    case "failed":
      return <Failed why={line.why} />
    case "ended":
      return <Ended line={line} />
    case "publish":
      return <Publish />
    case "now":
      return <Now since={line.since} />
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
  strong: { fontWeight: "600" },
  text: { paddingVertical: space.sm },
  quiet: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 40 },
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
  changes: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 44 },
  changesText: { flexShrink: 1, fontVariant: ["tabular-nums"] },
  pressed: { opacity: 0.55 },
  publish: { alignItems: "flex-start", paddingVertical: space.sm },
  now: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44 },
})
