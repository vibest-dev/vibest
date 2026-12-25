import { useBottomSheet } from "@expo/ui/community/bottom-sheet"
import type { AgentChat, Setting } from "@vibest/app-api/chat"
import { useState } from "react"
import { Keyboard } from "react-native"

import { harnessName } from "../marks.tsx"
import { Sheet } from "../sheet.tsx"
import { useTheme } from "../theme.ts"
import { Field, ListRow, Section, tap, Txt } from "../ui.tsx"

const MANY = 8

const thousands = (tokens: number) => `${Math.round(tokens / 1000)}K`

function Choices({
  setting: { label, value, options },
  onChoose,
}: {
  setting: Setting
  onChoose: AgentChat["change"]
}) {
  const { expand } = useBottomSheet()
  const [query, setQuery] = useState("")
  const [all, setAll] = useState(false)
  const many = options.length > MANY
  const things = `${label.toLowerCase()}s`
  const wanted = query.toLowerCase().split(" ")
  const folded = many && !all && query === ""

  const shown = options.filter((option) =>
    folded ? option.current : wanted.every((word) => option.label.toLowerCase().includes(word)),
  )

  const choose = ({ current, control }: Setting["options"][number]) => {
    tap()
    Keyboard.dismiss()
    setQuery("")
    setAll(false)

    if (!current) onChoose(control)
  }

  return (
    <Section title={label}>
      {many ? <Field label={`Search ${things}`} onChange={setQuery} onFocus={expand} value={query} /> : null}
      {options.length === 0 ? <ListRow title={value ?? "Not chosen"} /> : null}
      {shown.map((option) => (
        <ListRow checked={option.current} key={option.label} onPress={() => choose(option)} title={option.label} />
      ))}
      {folded ? (
        <ListRow
          onPress={() => {
            tap()
            setAll(true)
          }}
          title={`Show all ${options.length} ${things}`}
          tone="idle"
        />
      ) : null}
      {many && !folded && shown.length === 0 ? <ListRow title={`No ${things} found`} /> : null}
    </Section>
  )
}

export function SettingsSheet({
  chat,
  harness,
  open,
  onClose,
}: {
  chat: AgentChat
  harness: string
  open: boolean
  onClose: () => void
}) {
  const theme = useTheme()
  const { settings, fill, becomesDefault } = chat
  const name = harnessName(harness)
  const fixed = settings.every(({ options }) => options.length === 0)

  return (
    <Sheet onClose={onClose} open={open} tall title={name}>
      {settings.map((setting) => (
        <Choices key={setting.label} onChoose={chat.change} setting={setting} />
      ))}
      {fill === null ? null : (
        <Section title="Context">
          <ListRow
            detail={`${fill.percent} %`}
            title={`${thousands(fill.tokens)} of ${thousands(fill.window)} tokens`}
          />
        </Section>
      )}
      {becomesDefault || fixed ? (
        <Txt color={theme.mutedForeground} kind="footnote">
          {fixed
            ? `Change these in the terminal of ${name}.`
            : `What you choose also becomes the default for new sessions of ${name}.`}
        </Txt>
      ) : null}
    </Sheet>
  )
}
