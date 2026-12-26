import { queryOptions, useQueries, useQuery } from "@tanstack/react-query"
import { useApp } from "@vibest/app-api/context"
import type { DiffFile, DiffLine } from "@vibest/app-api/diff"
import { count } from "@vibest/app-api/rows"
import { answersOf, bodyOf, failureOf, lastLines, type StepBody, tookOf, wordsOf } from "@vibest/app-api/step"
import type { Step } from "@vibest/app-api/turns"
import type { ReactNode } from "react"
import { Pressable, StyleSheet, Text, View } from "react-native"

import { Icon, type IconName, ICONS } from "../icon.tsx"
import { useNow } from "../now.ts"
import { IOS } from "../platform.ts"
import { space, type Theme, useTheme } from "../theme.ts"
import { Button, tap, Txt } from "../ui.tsx"
import { plainText, spanColor, spansOf } from "./ansi.ts"
import { CodeCard } from "./code.tsx"
import { useChatPlace, useOpenAgent } from "./context.ts"
import { SECOND, Took } from "./elapsed.tsx"
import { FilesRow } from "./files.tsx"
import { Markdown } from "./markdown.tsx"
import { Spinner } from "./spinner.tsx"

const STEP_ICONS: Readonly<Record<Step["kind"], IconName>> = {
  command: ICONS.command,
  edit: ICONS.edit,
  read: ICONS.file,
  search: ICONS.search,
  web: ICONS.web,
  agent: ICONS.agents,
  other: ICONS.tool,
}

const FEW_LINES = 16

export function Fold({
  icon,
  label,
  open,
  onPress,
  children,
  trailing,
  inside = false,
}: {
  icon: IconName
  label: string
  open: boolean | null
  onPress: () => void
  children: ReactNode
  trailing?: ReactNode
  inside?: boolean
}) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={open === null ? {} : { expanded: open }}
      android_ripple={{ color: theme.pressed }}
      onPress={() => {
        tap()
        onPress()
      }}
      style={({ pressed }) => [styles.fold, inside ? styles.inside : null, pressed && IOS ? styles.pressed : null]}
    >
      <Icon color={theme.mutedForeground} name={icon} size={16} />
      <Txt color={theme.mutedForeground} kind="subhead" numberOfLines={1} style={styles.words}>
        {children}
      </Txt>
      {trailing}
      <View style={open === true ? styles.turned : null}>
        <Icon color={theme.faint} name={open === null ? ICONS.chevron : ICONS.fold} size={13} />
      </View>
    </Pressable>
  )
}

function Ansi({ text }: { text: string }) {
  const theme = useTheme()

  return (
    <Txt kind="mono" selectable>
      {spansOf(text).map((span, n) => (
        <Text key={n} style={{ color: spanColor(span, theme), fontWeight: span.strong ? "600" : "400" }}>
          {span.text}
        </Text>
      ))}
    </Txt>
  )
}

const lineLook = (kind: DiffLine["kind"], theme: Theme) => {
  switch (kind) {
    case "added":
      return { sign: "+", color: theme.added.text, back: theme.added.fill }
    case "removed":
      return { sign: "−", color: theme.removed.text, back: theme.removed.fill }
    case "same":
    case "gap":
      return { sign: " ", color: theme.mutedForeground, back: "transparent" }
  }
}

const textOf = ({ kind, text }: DiffLine) => (kind === "gap" ? `⋯ ${text}` : text === "" ? " " : text)

export function DiffLines({ lines }: { lines: readonly DiffLine[] }) {
  const theme = useTheme()
  const digits = String(Math.max(...lines.map(({ number }) => number ?? 0))).length

  return (
    <View style={styles.diff}>
      {lines.map((line, n) => {
        const { sign, color, back } = lineLook(line.kind, theme)

        return (
          <View key={n} style={[styles.diffLine, { backgroundColor: back }]}>
            <Txt color={theme.faint} kind="mono" style={styles.number}>
              {String(line.number ?? "").padStart(digits)}
            </Txt>
            <Txt color={color} kind="mono">
              {sign}
            </Txt>
            <Txt color={line.kind === "gap" ? theme.faint : theme.foreground} kind="mono" selectable>
              {textOf(line)}
            </Txt>
          </View>
        )
      })}
    </View>
  )
}

export function Diff({ files, lines }: { files: readonly DiffFile[]; lines?: number }) {
  return files.map((file) => (
    <CodeCard
      copies={file.lines.map(textOf).join("\n")}
      key={file.path}
      title={`${file.path}  +${file.added} −${file.removed}`}
    >
      <DiffLines lines={file.lines.slice(0, lines)} />
    </CodeCard>
  ))
}

function Output({ body, lines }: { body: Extract<StepBody, { readonly type: "output" }>; lines?: number }) {
  const theme = useTheme()
  const { text, earlier } = lines === undefined ? { text: body.text, earlier: 0 } : lastLines(body.text, lines)
  const hidden = earlier + body.earlier

  return (
    <CodeCard
      copies={[body.command, plainText(body.text)].filter(Boolean).join("\n\n")}
      title={body.command === null ? "Details" : "Terminal"}
    >
      <View style={styles.output}>
        {body.command === null ? null : (
          <Txt kind="mono" selectable>
            <Text style={{ color: theme.faint }}>$ </Text>
            {body.command}
          </Txt>
        )}
        {hidden === 0 ? null : (
          <Txt color={theme.faint} kind="footnote">
            {count(hidden, "earlier line")}
          </Txt>
        )}
        {text === "" ? null : <Ansi text={text} />}
      </View>
    </CodeCard>
  )
}

const linesOf = (body: StepBody): number => {
  switch (body.type) {
    case "words":
      return 0
    case "output":
      return body.text.split("\n").length
    case "diff":
      return Math.max(...body.files.map(({ lines }) => lines.length))
  }
}

function Body({ body, lines }: { body: StepBody; lines?: number }) {
  switch (body.type) {
    case "words":
      return <Markdown text={body.text} />
    case "output":
      return <Output body={body} lines={lines} />
    case "diff":
      return <Diff files={body.files} lines={lines} />
  }
}

const usePartQuery = () => {
  const { api } = useApp()
  const { environmentId, sessionId } = useChatPlace()

  return (partRef: string, version: string) =>
    queryOptions({
      queryKey: ["transcript-part", environmentId, sessionId, partRef, version],
      queryFn: () => api.part(sessionId, environmentId, partRef),
    })
}

export const usePart = (partRef: string, version: string) => useQuery(usePartQuery()(partRef, version))

export const useAnswers = (asked: readonly Step[]): string => {
  const partQuery = usePartQuery()

  return useQueries({
    queries: asked.map(({ ref, state }) => partQuery(ref, state)),
    combine: (parts) => parts.flatMap(({ data }) => (data === undefined ? [] : answersOf(data))).join(", "),
  })
}

export function PartBody({ partRef, version, title }: { partRef: string; version: string; title: string }) {
  const theme = useTheme()
  const { show } = useChatPlace()
  const read = usePart(partRef, version)

  if (read.isPending) return <Spinner style={styles.wait} />
  const body = read.data === undefined ? null : bodyOf(read.data)

  if (body === null)
    return (
      <View style={styles.unread}>
        <Txt color={theme.mutedForeground} kind="subhead">
          Couldn't load this step
        </Txt>
        <Button kind="secondary" onPress={() => void read.refetch()} small>
          Try again
        </Button>
      </View>
    )

  const lines = linesOf(body)

  return (
    <View style={styles.body}>
      <Body body={body} lines={FEW_LINES} />
      {lines <= FEW_LINES ? null : (
        <Button kind="plain" onPress={() => show({ title, body: <Body body={body} /> })} small>
          {`Show all ${lines} lines`}
        </Button>
      )}
    </View>
  )
}

export function LineCounts({ added, removed }: { added: number; removed: number }) {
  const theme = useTheme()

  return (
    <Txt kind="footnote" style={styles.numbers}>
      <Text style={{ color: theme.added.text }}>+{added}</Text>{" "}
      <Text style={{ color: theme.removed.text }}>−{removed}</Text>
    </Txt>
  )
}

function StepEnd({ step }: { step: Step }) {
  const theme = useTheme()
  const now = useNow(SECOND, step.state === "running")
  const took = tookOf(step, now)

  return (
    <>
      {step.added + step.removed === 0 ? null : <LineCounts added={step.added} removed={step.removed} />}
      {step.state === "failed" ? (
        <Txt color={theme.destructive} kind="footnote" style={styles.numbers}>
          {failureOf(step)}
        </Txt>
      ) : null}
      {step.state === "stopped" ? (
        <Txt color={theme.mutedForeground} kind="footnote">
          stopped
        </Txt>
      ) : null}
      {took === null ? null : (
        <Took color={theme.faint} kind="footnote">
          {took}
        </Took>
      )}
      {step.state === "running" ? <Spinner /> : null}
    </>
  )
}

const stepLabel = (step: Step): string => {
  const { verb, object, folder } = wordsOf(step)
  const what = folder === "" ? object : `${folder}/${object}`
  const state = { running: "running", done: "", failed: failureOf(step), stopped: "stopped" }[step.state]
  const lines = step.added + step.removed === 0 ? "" : `${step.added} added, ${step.removed} removed`

  return [[step.kind === "edit" ? "Edited" : verb, what].filter(Boolean).join(" "), lines, state]
    .filter(Boolean)
    .join(", ")
}

export function StepRow({ step, inside }: { step: Step; inside: boolean }) {
  const theme = useTheme()
  const openAgent = useOpenAgent()
  const { environmentId, open, toggle } = useChatPlace()
  const { verb, object, folder, code } = wordsOf(step)
  const { agent } = step
  const opened = open.has(step.id)

  return (
    <View>
      <Fold
        icon={STEP_ICONS[step.kind]}
        inside={inside}
        label={stepLabel(step)}
        onPress={() =>
          agent === null ? toggle(step.id) : openAgent(agent.environmentId ?? environmentId, agent.sessionId)
        }
        open={agent === null ? opened : null}
        trailing={<StepEnd step={step} />}
      >
        {verb === "" ? null : `${verb} `}
        <Text style={[{ color: theme.foreground }, code ? styles.code : null]}>{object}</Text>
        {folder === "" ? null : <Text style={{ color: theme.faint }}>{`  ${folder}`}</Text>}
      </Fold>
      {!opened || agent !== null ? null : step.files.length > 0 ? (
        <FilesRow files={step.files} mine={false} />
      ) : (
        <PartBody partRef={step.ref} title={object} version={step.state} />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  fold: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 40 },
  inside: { paddingLeft: space.xl },
  pressed: { opacity: 0.55 },
  words: { flex: 1 },
  turned: { transform: [{ rotate: "180deg" }] },
  code: { fontFamily: IOS ? "ui-monospace" : "monospace", fontSize: 13 },
  numbers: { fontVariant: ["tabular-nums"] },
  wait: { alignSelf: "flex-start", paddingVertical: space.md },
  unread: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: space.xs },
  body: { gap: space.sm, paddingBottom: space.sm, alignItems: "stretch" },
  diff: { minWidth: "100%" },
  diffLine: { flexDirection: "row", gap: space.sm, paddingRight: space.md },
  number: { fontVariant: ["tabular-nums"] },
  output: { gap: 6 },
})
