import type { AgentChat, Setting } from "@vibest/app-api/chat"
import { useState } from "react"
import { Keyboard, StyleSheet, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { harnessName } from "../marks.tsx"
import { Sheet } from "../sheet.tsx"
import { space, useTheme } from "../theme.ts"
import { Field, ListRow, Section, tap, Txt } from "../ui.tsx"

const MANY = 8

const thousands = (tokens: number) => `${Math.round(tokens / 1000)}K`

export function Choices({
  setting: { label, value, options },
  onChoose,
}: {
  setting: Setting
  onChoose: AgentChat["change"]
}) {
  const theme = useTheme()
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
      {many ? (
        <View style={styles.around}>
          <View style={[styles.search, { backgroundColor: theme.fill }]}>
            <Icon color={theme.mutedForeground} name={ICONS.search} size={18} />
            <View style={styles.field}>
              <Field label={`Search ${things}`} onChange={setQuery} value={query} />
            </View>
          </View>
        </View>
      ) : null}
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

export const modelsFailed = (name: string) => `Couldn't load the models of ${name}. Trying again soon.`

const noteOf = ({ missing, becomesDefault, settings }: AgentChat, name: string): string | null => {
  if (missing === "loading") return `Loading the models of ${name}…`

  if (missing === "failed") return modelsFailed(name)

  if (settings.every(({ options }) => options.length === 0)) return `Change these in the terminal of ${name}.`

  return becomesDefault ? `Also applies to new ${name} agents.` : null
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
  const { settings, fill } = chat
  const name = harnessName(harness)
  const note = noteOf(chat, name)

  return (
    <Sheet onClose={onClose} open={open} tall="whole" title={name}>
      {settings.map((setting) => (
        <Choices key={setting.label} onChoose={chat.change} setting={setting} />
      ))}
      {fill === null ? null : (
        <Section title="Context">
          <ListRow
            detail={`${fill.percent}%`}
            title={`${thousands(fill.tokens)} of ${thousands(fill.window)} tokens`}
          />
        </Section>
      )}
      {note === null ? null : (
        <Txt color={theme.mutedForeground} kind="footnote">
          {note}
        </Txt>
      )}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  around: { padding: space.sm },
  search: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderCurve: "continuous",
    paddingLeft: space.md,
  },
  field: { flex: 1, marginLeft: -space.sm },
})
