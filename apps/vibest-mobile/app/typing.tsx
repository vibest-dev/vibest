import { File, Paths } from "expo-file-system"
import { useLocalSearchParams } from "expo-router"
import { useIsFocused } from "expo-router/react-navigation"
import { useEffect, useState } from "react"
import { ScrollView, TextInput } from "react-native"

import { useOwnText } from "../src/own-text.ts"
import { type, useTheme } from "../src/theme.ts"
import { Button, Txt } from "../src/ui.tsx"

const LINK = "https://mini.tail1.ts.net/auth/enter?code=9e9cfd40ae51bead98b45a81058f54d0"

const SENTENCE = "Look at the list of orders and tell me which of them are late today"

const said: string[] = []

interface Props {
  readonly kind: string
  readonly value: string
  readonly onChange: (text: string) => void
}

const useShape = (kind: string) => {
  const theme = useTheme()
  const many = kind.startsWith("many")

  return {
    autoCapitalize: many ? ("sentences" as const) : ("none" as const),
    autoCorrect: many,
    keyboardType: many ? ("default" as const) : ("url" as const),
    multiline: many,
    placeholder: "Type here",
    style: [
      type.body,
      { minHeight: many ? 120 : 52, padding: 12, color: theme.foreground, backgroundColor: theme.card },
      kind.endsWith("plain") ? { lineHeight: undefined } : null,
    ],
    testID: "typed",
  }
}

function Held({ kind, value, onChange }: Props) {
  return <TextInput {...useShape(kind)} onChangeText={onChange} value={value} />
}

function Own({ kind, value, onChange }: Props) {
  return <TextInput {...useShape(kind)} {...useOwnText(value, onChange)} />
}

export default function TypingRoute() {
  const { kind = "one-value", busy = "0" } = useLocalSearchParams<{ kind?: string; busy?: string }>()

  return <Typing busy={busy} key={kind + busy} kind={kind} />
}

function Typing({ kind, busy }: { kind: string; busy: string }) {
  const want = kind.startsWith("many") ? SENTENCE : LINK
  const focused = useIsFocused()
  const [text, setText] = useState("")
  const [round, setRound] = useState(0)
  const [ticks, setTicks] = useState(0)

  useEffect(() => {
    if (!busy.startsWith("busy") || !focused) return

    const timer = setInterval(() => {
      const until = Date.now() + 40

      while (Date.now() < until);
      setTicks((now) => now + 1)
    }, 60)

    return () => clearInterval(timer)
  }, [busy, focused])

  const note = (step: string, right: string) => {
    said.push(JSON.stringify({ kind, busy, round, step, ok: text === right, text }))
    new File(Paths.document, "typing.txt").write(said.join("\n"))
  }

  const Shown = kind.endsWith("own") ? Own : Held

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="always">
      <Button
        onPress={() => {
          note("typed", want)
          setText("")
          setRound(round + 1)
        }}
        testID="next"
      >
        Next
      </Button>
      <Button
        onPress={() => {
          note("before", "Abc")
          setText("Start: ")
        }}
        testID="put"
      >
        Put
      </Button>
      <Button onPress={() => note("after", "Start: and more")} testID="check">
        Check
      </Button>
      <Txt>{`${kind} ${busy} round ${round} ticks ${ticks}`}</Txt>
      <Shown key={kind.endsWith("own") ? 0 : round} kind={kind} onChange={setText} value={text} />
    </ScrollView>
  )
}
