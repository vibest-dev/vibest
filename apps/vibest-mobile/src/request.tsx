import { useChoices } from "@vibest/app-api/requests"
import type { Request } from "@vibest/schema/request"
import { useState } from "react"
import { StyleSheet, View } from "react-native"

import { useTheme } from "./theme.ts"
import { Body, Button, Field, Ghost, Muted } from "./ui.tsx"

interface AskedProps<Asked> {
  readonly asked: Asked
  readonly disabled: boolean
  readonly onAnswer: (answer: Request.Answer) => void
}

type Choosable = Extract<Request.Asked, { readonly options: unknown }>

type Questioned = Extract<Request.Asked, { readonly type: "question" }>

function Choice({ asked, disabled, onAnswer }: AskedProps<Choosable>) {
  const [text, setText] = useState("")
  const words = text.trim()

  return (
    <>
      {asked.type === "plan" ? (
        <Body>{asked.plan}</Body>
      ) : (
        <>
          <Muted>{asked.title === asked.detail ? asked.toolName : `${asked.toolName} ${asked.title}`}</Muted>
          <Body>{asked.detail}</Body>
          {asked.facts.map((fact) => (
            <Body key={fact}>{fact}</Body>
          ))}
        </>
      )}
      <Field label="What to do instead" onChange={setText} placeholder="With a no: what to do instead" value={text} />
      {asked.options.map(({ optionId, label, effect }) => {
        const Press = effect === "allow" ? Button : Ghost

        return (
          <Press
            disabled={disabled}
            key={optionId}
            onPress={() =>
              onAnswer({ type: "option", optionId, ...(effect === "deny" && words !== "" && { text: words }) })
            }
          >
            {label}
          </Press>
        )
      })}
    </>
  )
}

function Questions({ asked: { questions }, disabled, onAnswer }: AskedProps<Questioned>) {
  const { answers, choices, complete, pick, write } = useChoices(questions)

  return (
    <>
      {questions.map(({ question, options }, n) => (
        <View key={n} style={styles.stack}>
          <Body>{question}</Body>
          {options.map(({ label, description }) => (
            <View key={label}>
              <Ghost disabled={disabled} onPress={() => pick(n, label)}>
                {answers[n]!.labels.includes(label) ? `✓ ${label}` : label}
              </Ghost>
              {description === undefined ? null : <Muted>{description}</Muted>}
            </View>
          ))}
          <Field
            label={`Your own answer: ${question}`}
            onChange={(own) => write(n, own)}
            placeholder="Your own answer"
            value={answers[n]!.own}
          />
        </View>
      ))}
      <Button disabled={disabled || !complete} onPress={() => onAnswer({ type: "choices", choices })}>
        Answer
      </Button>
    </>
  )
}

export function RequestCard({ asked, ...props }: AskedProps<Request.Asked>) {
  const theme = useTheme()

  return (
    <View style={[styles.stack, styles.card, { backgroundColor: theme.card }]}>
      {asked.type === "question" ? <Questions asked={asked} {...props} /> : <Choice asked={asked} {...props} />}
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
  card: { borderRadius: 12, padding: 12 },
})
