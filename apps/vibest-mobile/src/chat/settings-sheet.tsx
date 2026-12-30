import type { AgentChat, Setting } from "@vibest/app-api/chat"
import { useState } from "react"
import { Keyboard, StyleSheet, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { harnessName } from "../marks.tsx"
import { Sheet } from "../sheet.tsx"
import { space, useTheme } from "../theme.ts"
import { Field, ListRow, Section, tap, Txt } from "../ui.tsx"

export const MANY_CHOICES = 8

const FITS_ROWS = 6

const thousands = (tokens: number) => `${Math.round(tokens / 1000)}K`

export function Choices({
  setting: { label, value, options },
  onChoose,
  titled = true,
}: {
  setting: Setting
  onChoose: AgentChat["change"]
  titled?: boolean
}) {
  const theme = useTheme()
  const [query, setQuery] = useState("")
  const [all, setAll] = useState(false)
  const many = options.length > MANY_CHOICES
  const things = `${label.toLowerCase()}s`
  const wanted = query.toLowerCase().split(" ")
  const folded = many && !all && query === ""

  const shown = options.filter((option) =>
    folded ? option.current : wanted.every((word) => option.label.toLowerCase().includes(word)),
  )

  const choose = ({ current, model }: Setting["options"][number]) => {
    tap()
    Keyboard.dismiss()
    setQuery("")
    setAll(false)

    if (!current) onChoose(model)
  }

  return (
    <Section title={titled ? label : undefined}>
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
        <ListRow
          checked={option.current}
          key={`${option.model.providerId ?? ""}:${option.model.id}:${option.model.variant ?? ""}`}
          onPress={() => choose(option)}
          title={option.label}
        />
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
  const { settings, fill } = chat
  const name = harnessName(harness)
  const note = noteOf(chat, name)

  const hasSearch = settings.some(({ options }) => options.length > MANY_CHOICES)

  const rows =
    settings.reduce((sum, { label, options }) => sum + Math.max(1, options.length) + (label === "Model" ? 0 : 1), 0) +
    (fill === null ? 0 : 2) +
    (note === null ? 0 : 1)

  const tall = hasSearch ? "whole" : rows > FITS_ROWS

  return (
    <Sheet onClose={onClose} open={open} tall={tall} title="Model">
      {settings.map((setting) => (
        <Choices key={setting.label} onChoose={chat.change} setting={setting} titled={setting.label !== "Model"} />
      ))}
      {fill === null ? null : (
        <Section title="Context">
          <ListRow
            detail={`${fill.percent}%`}
            title={`${thousands(fill.tokens)} of ${thousands(fill.window)} tokens`}
          />
        </Section>
      )}
      {note === null ? null : <Txt kind="small">{note}</Txt>}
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
