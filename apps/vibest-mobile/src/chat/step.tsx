import type { DiffFile, DiffLine } from "@vibest/app-api/diff"
import { failureOf, opens, tookOf, wordsOf } from "@vibest/app-api/step"
import type { Step } from "@vibest/app-api/turns"
import { type ReactNode, useState } from "react"
import { Pressable, StyleSheet, Text, View } from "react-native"

import { Icon, type IconName, ICONS } from "../icon.tsx"
import { useNow } from "../now.ts"
import { IOS } from "../platform.ts"
import { space, type Theme, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"
import { CodeCard } from "./code.tsx"
import { Content } from "./content.tsx"
import { useChatPlace, useOpenAgent } from "./context.ts"
import { SECOND, Took } from "./elapsed.tsx"
import { FilesRow } from "./files.tsx"
import { useLoadPart } from "./part.ts"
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

interface StepLine {
  readonly icon: IconName
  readonly label: string
  readonly children: ReactNode
  readonly trailing?: ReactNode
  readonly inside?: boolean
}

function Words({ icon, children, trailing }: Pick<StepLine, "icon" | "children" | "trailing">) {
  const theme = useTheme()

  return (
    <>
      <Icon color={theme.mutedForeground} name={icon} size={16} />
      <Txt color={theme.mutedForeground} kind="subhead" numberOfLines={1} style={styles.words}>
        {children}
      </Txt>
      {trailing}
    </>
  )
}

export function Still({ label, inside = false, ...words }: StepLine) {
  return (
    <View accessibilityLabel={label} accessible style={[styles.fold, inside ? styles.inside : null]}>
      <Words {...words} />
    </View>
  )
}

export function Fold({
  label,
  open,
  onPress,
  inside = false,
  ...words
}: StepLine & { open: boolean | null; onPress: () => void }) {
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
      <Words {...words} />
      <View style={open === true ? styles.turned : null}>
        <Icon color={theme.faint} name={open === null ? ICONS.chevron : ICONS.fold} size={13} />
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

  const line = {
    icon: STEP_ICONS[step.kind],
    inside,
    label: stepLabel(step),
    trailing: <StepEnd step={step} />,
    children: (
      <>
        {verb === "" ? null : `${verb} `}
        <Text style={[{ color: theme.foreground }, code ? styles.code : null]}>{object}</Text>
        {folder === "" ? null : <Text style={{ color: theme.faint }}>{`  ${folder}`}</Text>}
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
  inside: { paddingLeft: space.xl },
  pressed: { opacity: 0.55 },
  words: { flex: 1 },
  turned: { transform: [{ rotate: "180deg" }] },
  code: { fontFamily: IOS ? "ui-monospace" : "monospace", fontSize: 13 },
  numbers: { fontVariant: ["tabular-nums"] },
  diff: { minWidth: "100%" },
  diffLine: { flexDirection: "row", gap: space.sm, paddingRight: space.md },
  number: { fontVariant: ["tabular-nums"] },
})
