import type { DiffFile, DiffLine } from "@vibest/app-api/diff"
import { failureOf, opens, tookOf, wordsOf } from "@vibest/app-api/step"
import type { Step } from "@vibest/app-api/turns"
import { type ReactNode, useState } from "react"
import { Pressable, StyleSheet, Text, View } from "react-native"

import { type ActionIcon, Icon } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { inlineCode, space, type Theme, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"
import { CodeCard } from "./code.tsx"
import { Content } from "./content.tsx"
import { useChatPlace, useOpenAgent } from "./context.ts"
import { Took } from "./elapsed.tsx"
import { FilesRow } from "./files.tsx"
import { useLoadPart } from "./part.ts"
import { Spinner } from "./spinner.tsx"

const STEP_ICONS: Readonly<Record<Step["kind"], ActionIcon>> = {
  command: "terminal",
  edit: "square-pen",
  read: "file-text",
  search: "search",
  web: "globe",
  agent: "layers",
  other: "wrench",
}

type StepLead =
  | { readonly icon: ActionIcon; readonly leading?: undefined }
  | { readonly icon?: undefined; readonly leading: ReactNode }

type StepLine = StepLead & {
  readonly label: string
  readonly children: ReactNode
  readonly trailing?: ReactNode
  readonly inside?: boolean
}

function Words(props: StepLine) {
  const theme = useTheme()

  return (
    <>
      {props.icon === undefined ? (
        <View style={styles.leading}>{props.leading}</View>
      ) : (
        <Icon color={theme.mutedForeground} name={props.icon} size={16} />
      )}
      <Txt color={theme.mutedForeground} numberOfLines={1} style={styles.words}>
        {props.children}
      </Txt>
      {props.trailing}
    </>
  )
}

export function Still(props: StepLine) {
  return (
    <View accessibilityLabel={props.label} accessible style={[styles.fold, props.inside ? styles.inside : null]}>
      <Words {...props} />
    </View>
  )
}

export function Fold(props: StepLine & { open: boolean | null; onPress: () => void }) {
  const theme = useTheme()
  const { label, open, onPress, inside = false } = props

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={open === null ? {} : { expanded: open }}
      android_ripple={{ color: theme.pressed }}
      aria-expanded={open ?? undefined}
      onPress={() => {
        tap()
        onPress()
      }}
      style={({ pressed }) => [styles.fold, inside ? styles.inside : null, pressed && IOS ? styles.pressed : null]}
    >
      <Words {...props} />
      <View style={open === true ? styles.turned : null}>
        <Icon color={theme.faint} name={open === null ? "chevron-right" : "chevron-down"} size={13} />
      </View>
    </Pressable>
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
            <Txt color={theme.faint} kind="code" style={styles.number}>
              {String(line.number ?? "").padStart(digits)}
            </Txt>
            <Txt color={color} kind="code">
              {sign}
            </Txt>
            <Txt color={line.kind === "gap" ? theme.faint : theme.foreground} kind="code" selectable>
              {textOf(line)}
            </Txt>
          </View>
        )
      })}
    </View>
  )
}

export function Diff({ files }: { files: readonly DiffFile[] }) {
  return files.map((file) => (
    <CodeCard
      copies={file.lines.map(textOf).join("\n")}
      key={file.path}
      title={`${file.path}  +${file.added} −${file.removed}`}
    >
      <DiffLines lines={file.lines} />
    </CodeCard>
  ))
}

export function LineCounts({ added, removed }: { added: number; removed: number }) {
  const theme = useTheme()

  return (
    <Txt kind="small" style={styles.numbers}>
      <Text style={{ color: theme.added.text }}>+{added}</Text>{" "}
      <Text style={{ color: theme.removed.text }}>−{removed}</Text>
    </Txt>
  )
}

function StepEnd({ step }: { step: Step }) {
  const theme = useTheme()
  const took = tookOf(step)

  return (
    <>
      {step.added + step.removed === 0 ? null : <LineCounts added={step.added} removed={step.removed} />}
      {step.state === "failed" ? (
        <Txt color={theme.destructive} kind="small" style={styles.numbers}>
          {failureOf(step)}
        </Txt>
      ) : null}
      {step.state === "stopped" ? <Txt kind="small">stopped</Txt> : null}
      {step.state === "denied" ? <Txt kind="small">not run</Txt> : null}
      {took === null ? null : <Took>{took}</Took>}
    </>
  )
}

const stepLabel = (step: Step): string => {
  const { verb, object, folder } = wordsOf(step)
  const what = folder === "" ? object : `${folder}/${object}`

  const state = { running: "running", done: "", failed: failureOf(step), stopped: "stopped", denied: "not run" }[
    step.state
  ]

  const lines = step.added + step.removed === 0 ? "" : `${step.added} added, ${step.removed} removed`

  return [[step.kind === "edit" ? "Edited" : verb, what].filter(Boolean).join(" "), lines, state]
    .filter(Boolean)
    .join(", ")
}

function KeptStep({ step, line }: { step: Step; line: StepLine }) {
  const { open, toggle } = useChatPlace()
  const load = useLoadPart()
  const [loading, setLoading] = useState(false)
  const isOpen = open.has(step.id)

  const press = async () => {
    if (loading) return

    if (!isOpen && step.content?.type === "plan") {
      setLoading(true)
      await load(step.place, step.state)
      setLoading(false)
    }

    toggle(step.id)
  }

  return (
    <>
      <Fold {...line} onPress={() => void press()} open={isOpen} trailing={loading ? <Spinner /> : line.trailing} />
      {isOpen ? <Content step={step} /> : null}
    </>
  )
}

export function StepRow({ step, inside }: { step: Step; inside: boolean }) {
  const theme = useTheme()
  const openAgent = useOpenAgent()
  const { environmentId } = useChatPlace()
  const { verb, object, folder, code } = wordsOf(step)
  const { agent, files } = step

  const line: StepLine = {
    icon: STEP_ICONS[step.kind],
    inside,
    label: stepLabel(step),
    trailing: <StepEnd step={step} />,
    children: (
      <>
        {verb === "" ? null : `${verb} `}
        <Text style={[{ color: theme.foreground }, code ? inlineCode : null]}>{object}</Text>
        {folder === "" ? null : <Txt kind="small">{`  ${folder}`}</Txt>}
      </>
    ),
  }

  if (agent !== null)
    return (
      <Fold {...line} onPress={() => openAgent(agent.environmentId ?? environmentId, agent.sessionId)} open={null} />
    )

  if (opens(step)) return <KeptStep line={line} step={step} />

  return (
    <>
      <Still {...line} />
      {files.length === 0 ? null : <FilesRow files={files} mine={false} />}
    </>
  )
}

const styles = StyleSheet.create({
  fold: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 40 },
  leading: { width: 16, alignItems: "center", justifyContent: "center" },
  inside: { paddingLeft: space.xl },
  pressed: { opacity: 0.55 },
  words: { flex: 1 },
  turned: { transform: [{ rotate: "180deg" }] },
  numbers: { fontVariant: ["tabular-nums"] },
  diff: { flexGrow: 1 },
  diffLine: { flexDirection: "row", gap: space.sm, paddingRight: space.md },
  number: { fontVariant: ["tabular-nums"] },
})
