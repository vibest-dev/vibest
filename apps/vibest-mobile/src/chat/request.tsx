import { diffOf } from "@vibest/app-api/diff"
import { type Given, localPath, refusalOf, useChoices } from "@vibest/app-api/requests"
import type { Request } from "@vibest/schema/request"
import { type ReactNode, useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"

import { Icon, type IconName, ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { space, useTheme } from "../theme.ts"
import { Button, success, tap, Txt } from "../ui.tsx"
import { DockCard } from "./card.tsx"
import { CodeBlock } from "./code.tsx"
import { useChatPlace } from "./context.ts"
import { MessageField } from "./field.tsx"
import { Markdown } from "./markdown.tsx"
import { Diff } from "./step.tsx"

type AskedOf<T extends Request.Asked["type"]> = Extract<Request.Asked, { readonly type: T }>

export interface AskedCardProps {
  readonly request: Request.Info
  readonly many: number
  readonly directory: string
  readonly open: boolean
  readonly busy: boolean
  readonly onToggle: () => void
  readonly onAnswer: (answer: Request.Answer) => void
}

interface PartProps<Asked> extends AskedCardProps {
  readonly asked: Asked
  readonly detail: string | undefined
}

const SHORT = 10

function Options({
  options,
  busy,
  onChoose,
}: {
  options: readonly Request.Option[]
  busy: boolean
  onChoose: (option: Request.Option) => void
}) {
  const button = (option: Request.Option) => (
    <Button
      disabled={busy}
      key={option.optionId}
      kind={option.effect === "allow" ? "primary" : "secondary"}
      onPress={() => {
        success()
        onChoose(option)
      }}
      small
    >
      {option.label}
    </Button>
  )

  const short = options.filter(({ label, effect }) => label.length <= SHORT && effect !== "allow_always").toReversed()

  if (short.length !== 2) return options.map(button)

  return (
    <>
      <View style={styles.side}>
        {short.map((option) => (
          <View key={option.optionId} style={styles.half}>
            {button(option)}
          </View>
        ))}
      </View>
      {options.filter((option) => !short.includes(option)).map(button)}
    </>
  )
}

function Facts({ facts }: { facts: readonly string[] }) {
  const theme = useTheme()

  return facts.map((fact) => (
    <View key={fact} style={styles.fact}>
      <Icon color={theme.warning} name={ICONS.error} size={15} />
      <Txt kind="footnote" style={styles.factText}>
        {fact}
      </Txt>
    </View>
  ))
}

function Refusing({
  asked,
  placeholder,
  open,
  busy,
  onAnswer,
}: Pick<AskedCardProps, "open" | "busy" | "onAnswer"> & {
  asked: AskedOf<"permission"> | AskedOf<"plan">
  placeholder: string
}) {
  const [text, setText] = useState("")
  const refusal = refusalOf(asked)

  if (refusal === undefined || !open) return null

  return (
    <MessageField
      canSend={text.trim() !== "" && !busy}
      label={placeholder}
      onChange={setText}
      onSend={() => onAnswer({ type: "option", optionId: refusal.optionId, text: text.trim() })}
      placeholder={placeholder}
      value={text}
    />
  )
}

function Wanted({ asked, directory }: { asked: AskedOf<"permission">; directory: string }) {
  const files = asked.kind === "edit" ? diffOf(asked.detail) : []

  return (
    <>
      {asked.title === asked.detail || files.length > 0 ? null : (
        <Txt selectable>{localPath(asked.title, directory)}</Txt>
      )}
      {files.length > 0 ? (
        <Diff files={files.map((file) => ({ ...file, path: localPath(file.path, directory) }))} />
      ) : asked.detail === "" ? null : (
        <CodeBlock code={asked.detail} language={asked.kind === "command" ? "Terminal" : asked.toolName} wraps />
      )}
      <Facts facts={asked.facts} />
    </>
  )
}

const PERMISSION_TITLES = new Map<string, string>([
  ["command", "Run this command?"],
  ["edit", "Make this edit?"],
  ["read", "Read this file?"],
  ["search", "Search here?"],
  ["web", "Open this page?"],
])

function Permission({ asked, detail, directory, open, busy, onToggle, onAnswer }: PartProps<AskedOf<"permission">>) {
  return (
    <>
      <DockCard
        actions={
          <Options
            busy={busy}
            onChoose={({ optionId }) => onAnswer({ type: "option", optionId })}
            options={asked.options}
          />
        }
        detail={detail}
        icon={ICONS.permission}
        onToggle={onToggle}
        open={open}
        title={PERMISSION_TITLES.get(asked.kind) ?? `Use ${asked.toolName}?`}
      >
        <Wanted asked={asked} directory={directory} />
      </DockCard>
      <Refusing
        asked={asked}
        busy={busy}
        onAnswer={onAnswer}
        open={open}
        placeholder="Or tell the agent what to do instead"
      />
    </>
  )
}

const PLAN_LINES = 4

const planStart = (plan: string) => plan.trim().split("\n").slice(0, PLAN_LINES).join("\n")

function Plan({ asked, detail, open, busy, onToggle, onAnswer }: PartProps<AskedOf<"plan">>) {
  const { show } = useChatPlace()

  return (
    <>
      <DockCard
        actions={
          <Options
            busy={busy}
            onChoose={({ optionId }) => onAnswer({ type: "option", optionId })}
            options={asked.options}
          />
        }
        detail={detail}
        icon={ICONS.plan}
        onToggle={onToggle}
        open={open}
        title="Go on with this plan?"
      >
        <Markdown text={planStart(asked.plan)} />
        <View style={styles.read}>
          <Button
            icon={ICONS.plan}
            kind="secondary"
            onPress={() =>
              show({
                title: "Plan",
                body: (
                  <View style={styles.plan}>
                    <Markdown text={asked.plan} />
                  </View>
                ),
              })
            }
            small
          >
            Read plan
          </Button>
        </View>
        <Facts facts={asked.facts} />
      </DockCard>
      <Refusing asked={asked} busy={busy} onAnswer={onAnswer} open={open} placeholder="Or say what to change" />
    </>
  )
}

function Choice({
  label,
  description,
  picked,
  multiple,
  onPress,
}: {
  label: string
  description: string | undefined
  picked: boolean
  multiple: boolean
  onPress: () => void
}) {
  const theme = useTheme()
  const icon: IconName = multiple ? (picked ? ICONS.checked : ICONS.unchecked) : picked ? ICONS.chosen : ICONS.open

  return (
    <Pressable
      accessibilityLabel={[label, description].filter(Boolean).join(": ")}
      accessibilityRole={multiple ? "checkbox" : "radio"}
      accessibilityState={{ checked: picked }}
      android_ripple={{ color: theme.pressed }}
      onPress={() => {
        tap()
        onPress()
      }}
      style={({ pressed }) => [
        styles.choice,
        { backgroundColor: picked ? theme.tintFill : theme.fill },
        pressed && IOS ? styles.pressed : null,
      ]}
    >
      <Icon color={picked ? theme.foreground : theme.faint} name={icon} size={20} />
      <View style={styles.choiceText}>
        <Txt kind="subhead" style={styles.strong}>
          {label}
        </Txt>
        {description === undefined ? null : (
          <Txt color={theme.mutedForeground} kind="footnote">
            {description}
          </Txt>
        )}
      </View>
    </Pressable>
  )
}

const NONE: Given = { labels: [], own: "" }

function Questions({ asked, detail, open, busy, onToggle, onAnswer }: PartProps<AskedOf<"question">>) {
  const { questions } = asked
  const { answers, choices, pick, write } = useChoices(questions)
  const [at, setAt] = useState(0)
  const question = questions[at]
  const given = answers[at] ?? NONE
  const last = at === questions.length - 1
  const goes = (choices[at]?.length ?? 0) > 0 && !(last && busy)
  const ownWords = question?.options.length === 0 ? "Your answer" : "Or in your own words"

  const go = () => {
    if (!last) return setAt(at + 1)
    success()
    onAnswer({ type: "choices", choices })
  }

  if (question === undefined) return null

  return (
    <>
      <DockCard
        actions={
          <View style={styles.side}>
            {at === 0 ? null : (
              <View style={styles.half}>
                <Button kind="secondary" onPress={() => setAt(at - 1)} small>
                  Back
                </Button>
              </View>
            )}
            <View style={styles.half}>
              <Button disabled={!goes} onPress={go} small>
                {last ? "Answer" : "Next"}
              </Button>
            </View>
          </View>
        }
        answers={question.options.map(({ label, description }) => (
          <Choice
            description={description}
            key={label}
            label={label}
            multiple={question.multiple}
            onPress={() => pick(at, label)}
            picked={given.labels.includes(label)}
          />
        ))}
        detail={questions.length === 1 ? detail : `Question ${at + 1} of ${questions.length}`}
        icon={ICONS.question}
        key={at}
        onToggle={onToggle}
        open={open}
        title={question.header ?? "A question for you"}
      >
        <Txt kind="headline">{question.question}</Txt>
      </DockCard>
      {open && question.ownWords !== false ? (
        <MessageField
          canSend={goes}
          label={ownWords}
          onChange={(own) => write(at, own)}
          onSend={go}
          placeholder={ownWords}
          value={given.own}
        />
      ) : null}
    </>
  )
}

export function AskedCard(props: AskedCardProps): ReactNode {
  const { asked, subagent } = props.request

  const detail =
    [subagent === undefined ? "" : `${subagent} asks`, props.many > 1 ? `1 of ${props.many}` : ""]
      .filter(Boolean)
      .join(" · ") || undefined

  switch (asked.type) {
    case "permission":
      return <Permission {...props} asked={asked} detail={detail} />
    case "plan":
      return <Plan {...props} asked={asked} detail={detail} />
    case "question":
      return <Questions {...props} asked={asked} detail={detail} />
  }
}

const styles = StyleSheet.create({
  strong: { fontWeight: "600" },
  pressed: { opacity: 0.55 },
  plan: { paddingHorizontal: space.lg },
  side: { flexDirection: "row", gap: space.sm },
  half: { flex: 1 },
  fact: { flexDirection: "row", gap: space.sm, alignItems: "center" },
  factText: { flex: 1 },
  read: { alignSelf: "flex-start" },
  choice: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: 52,
    borderRadius: 14,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 10,
    overflow: "hidden",
  },
  choiceText: { flex: 1, gap: 2 },
})
