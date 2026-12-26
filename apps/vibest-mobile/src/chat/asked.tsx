import {
  type Answer,
  type Ask,
  decisionsOn,
  localPath,
  type Offer,
  offersIn,
  questionsOf,
  useChoices,
} from "@vibest/app-api/asks"
import { diffOf } from "@vibest/app-api/diff"
import type { Form } from "@vibest/schema/form"
import type { Permission as PermissionSchema } from "@vibest/schema/permission"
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

export interface AskedCardProps {
  readonly ask: Ask
  readonly many: number
  readonly directory: string
  readonly open: boolean
  readonly busy: boolean
  readonly onToggle: () => void
  readonly onAnswer: (answer: Answer) => void
}

interface PartProps extends Omit<AskedCardProps, "ask"> {
  readonly detail: string | undefined
}

const SHORT = 10

function Offers({ offers, busy, onAnswer }: { offers: readonly Offer[] } & Pick<AskedCardProps, "busy" | "onAnswer">) {
  const button = (offer: Offer) => (
    <Button
      disabled={busy}
      key={offer.id}
      kind={offer.narrowest ? "primary" : "secondary"}
      onPress={() => {
        success()
        onAnswer(offer.answer())
      }}
      small
    >
      {offer.label}
    </Button>
  )

  const short = offers
    .filter(({ label, narrowest, takesWords }) => label.length <= SHORT && (narrowest || takesWords))
    .toReversed()

  if (short.length !== 2) return offers.map(button)

  return (
    <>
      <View style={styles.side}>
        {short.map((offer) => (
          <View key={offer.id} style={styles.half}>
            {button(offer)}
          </View>
        ))}
      </View>
      {offers.filter((offer) => !short.includes(offer)).map(button)}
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
  offers,
  placeholder,
  open,
  busy,
  onAnswer,
}: Pick<AskedCardProps, "open" | "busy" | "onAnswer"> & { offers: readonly Offer[]; placeholder: string }) {
  const [text, setText] = useState("")
  const refusal = offers.find(({ takesWords }) => takesWords)

  if (refusal === undefined || !open) return null

  return (
    <MessageField
      canSend={text.trim() !== "" && !busy}
      label={placeholder}
      onChange={setText}
      onSend={() => onAnswer(refusal.answer(text.trim()))}
      placeholder={placeholder}
      value={text}
    />
  )
}

const LANGUAGES = new Map<string, string>([
  ["command", "Terminal"],
  ["edit", "Edit"],
  ["read", "Read"],
  ["search", "Search"],
  ["web", "Web"],
])

function Wanted({ permission, directory }: { permission: PermissionSchema.Info; directory: string }) {
  const { action, title, detail, facts } = permission
  const files = action === "edit" ? diffOf(detail) : []

  return (
    <>
      {title === detail || files.length > 0 ? null : <Txt selectable>{localPath(title, directory)}</Txt>}
      {files.length > 0 ? (
        <Diff files={files.map((file) => ({ ...file, path: localPath(file.path, directory) }))} />
      ) : detail === "" ? null : (
        <CodeBlock code={detail} language={LANGUAGES.get(action) ?? action} wraps />
      )}
      <Facts facts={facts} />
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

function Permission({
  permission,
  detail,
  directory,
  open,
  busy,
  onToggle,
  onAnswer,
}: PartProps & { permission: PermissionSchema.Info }) {
  const offers = decisionsOn(permission)

  return (
    <>
      <DockCard
        actions={<Offers busy={busy} offers={offers} onAnswer={onAnswer} />}
        detail={detail}
        icon={ICONS.permission}
        onToggle={onToggle}
        open={open}
        title={PERMISSION_TITLES.get(permission.action) ?? `Use ${permission.action}?`}
      >
        <Wanted directory={directory} permission={permission} />
      </DockCard>
      <Refusing
        busy={busy}
        offers={offers}
        onAnswer={onAnswer}
        open={open}
        placeholder="Or tell the agent what to do instead"
      />
    </>
  )
}

const PLAN_LINES = 4

const planStart = (plan: string) => plan.trim().split("\n").slice(0, PLAN_LINES).join("\n")

function Plan({ form, detail, open, busy, onToggle, onAnswer }: PartProps & { form: Form.Info }) {
  const { show } = useChatPlace()
  const { description: plan = "", facts } = form
  const offers = offersIn(form)

  return (
    <>
      <DockCard
        actions={<Offers busy={busy} offers={offers} onAnswer={onAnswer} />}
        detail={detail}
        icon={ICONS.plan}
        onToggle={onToggle}
        open={open}
        title="Go on with this plan?"
      >
        <Markdown text={planStart(plan)} />
        <View style={styles.read}>
          <Button
            icon={ICONS.plan}
            kind="secondary"
            onPress={() =>
              show({
                title: "Plan",
                body: (
                  <View style={styles.plan}>
                    <Markdown text={plan} />
                  </View>
                ),
              })
            }
            small
          >
            Read plan
          </Button>
        </View>
        <Facts facts={facts} />
      </DockCard>
      <Refusing busy={busy} offers={offers} onAnswer={onAnswer} open={open} placeholder="Or say what to change" />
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

function Questions({ form, detail, open, busy, onToggle, onAnswer }: PartProps & { form: Form.Info }) {
  const questions = questionsOf(form)
  const { answer, givenTo, choicesFor, pick, write } = useChoices(questions)
  const [at, setAt] = useState(0)
  const question = questions[at]

  if (question === undefined) return null

  const { options, multiple, header, words } = question
  const given = givenTo(question)
  const last = at === questions.length - 1
  const goes = choicesFor(question).length > 0 && !(last && busy)
  const ownWords = options.length === 0 ? "Your answer" : "Or in your own words"

  const go = () => {
    if (!last) return setAt(at + 1)
    success()
    onAnswer(answer())
  }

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
        answers={options.map(({ value, label, description }) => (
          <Choice
            description={description}
            key={value}
            label={label}
            multiple={multiple}
            onPress={() => pick(question, value)}
            picked={given.values.includes(value)}
          />
        ))}
        detail={questions.length === 1 ? detail : `Question ${at + 1} of ${questions.length}`}
        icon={ICONS.question}
        key={at}
        onToggle={onToggle}
        open={open}
        title={header ?? "A question for you"}
      >
        <Txt kind="headline">{words}</Txt>
        <Facts facts={form.facts} />
      </DockCard>
      {open && question.ownWords ? (
        <MessageField
          canSend={goes}
          label={ownWords}
          onChange={(own) => write(question, own)}
          onSend={go}
          placeholder={ownWords}
          value={given.own}
        />
      ) : null}
    </>
  )
}

export function AskedCard({ ask, ...props }: AskedCardProps): ReactNode {
  const { subagent } = ask.type === "permission" ? ask.permission : ask.form.metadata

  const detail =
    [subagent === undefined ? "" : `${subagent} asks`, props.many > 1 ? `1 of ${props.many}` : ""]
      .filter(Boolean)
      .join(" · ") || undefined

  if (ask.type === "permission") return <Permission {...props} detail={detail} permission={ask.permission} />

  return ask.form.metadata.kind === "plan" ? (
    <Plan {...props} detail={detail} form={ask.form} />
  ) : (
    <Questions {...props} detail={detail} form={ask.form} />
  )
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
