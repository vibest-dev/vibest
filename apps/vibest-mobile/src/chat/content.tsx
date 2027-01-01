import { contentOf, type StepContent, type Todo } from "@vibest/app-api/step-content"
import type { Step } from "@vibest/app-api/turns"
import { StyleSheet, View } from "react-native"

import { type ActionIcon, Icon } from "../icon.tsx"
import { space, useTheme } from "../theme.ts"
import { Button, Txt } from "../ui.tsx"
import { Markdown } from "./markdown.tsx"
import { usePart } from "./part.ts"
import { Spinner } from "./spinner.tsx"

export const TODO_ICONS: Readonly<Record<Todo["state"], ActionIcon>> = {
  done: "circle-check",
  current: "play",
  open: "status-todo",
  canceled: "x",
}

function Plan({ step }: { step: Step }) {
  const theme = useTheme()
  const { data, isPending, refetch } = usePart(step.place, step.state)

  if (isPending) return <Spinner style={styles.wait} />
  const content = data?.type === "dynamic-tool" ? contentOf(step.harness, data) : null

  if (content?.type === "plan" && content.text !== null) return <Markdown text={content.text} />

  return (
    <View style={styles.unread}>
      <Txt color={theme.mutedForeground}>Couldn't load this step</Txt>
      <Button kind="secondary" onPress={() => void refetch()} small>
        Try again
      </Button>
    </View>
  )
}

function Drawn({ content, step }: { content: StepContent; step: Step }) {
  const theme = useTheme()

  switch (content.type) {
    case "plan":
      return <Plan step={step} />
    case "todos":
      return content.todos.map(({ state, text }, n) => (
        <View key={n} style={styles.todo}>
          <Icon color={theme.mutedForeground} name={TODO_ICONS[state]} size={16} />
          <Txt color={state === "current" ? theme.foreground : theme.mutedForeground} style={styles.words}>
            {text}
          </Txt>
        </View>
      ))
    case "answers":
      return (
        <>
          {content.answers.map(({ question, choices, answer }, n) => (
            <View key={n}>
              <Txt color={theme.mutedForeground} selectable>
                {question}
              </Txt>
              <Txt selectable>
                {[...choices.map((choice) => `• ${choice}`), answer === "" ? "Not answered" : answer].join("\n")}
              </Txt>
            </View>
          ))}
          {step.reason === null ? null : <Txt selectable>{step.reason}</Txt>}
        </>
      )
  }
}

export function Content({ step }: { step: Step }) {
  return step.content === null ? null : (
    <View style={styles.content}>
      <Drawn content={step.content} step={step} />
    </View>
  )
}

const styles = StyleSheet.create({
  content: { gap: space.sm, paddingLeft: space.xl, paddingBottom: space.sm },
  todo: { flexDirection: "row", gap: space.sm },
  words: { flex: 1 },
  wait: { alignSelf: "flex-start", paddingVertical: space.md },
  unread: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: space.xs },
})
