import type { Setting, useChat } from "@vibest/app-api/chat"
import { useState } from "react"
import { ScrollView, StyleSheet, View } from "react-native"

import { Ghost, ListRow, Muted, Row, Section } from "./ui.tsx"

export function AgentControls({
  chat: { settings, note, used, commands, change },
  disabled,
  onChange,
  onCommand,
}: {
  chat: ReturnType<typeof useChat>
  disabled: boolean
  onChange: (control: Setting["options"][number]["control"]) => void
  onCommand: (name: string) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const toggle = (label: string) => setOpen(open === label ? null : label)
  const setting = settings.find(({ label }) => label === open)

  return (
    <View>
      {open === null ? null : (
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.options}>
          <Section title={open} {...(setting !== undefined && note !== null && { footer: note })}>
            {setting === undefined
              ? commands.map(({ name, description }) => (
                  <ListRow
                    key={name}
                    onPress={() => {
                      setOpen(null)
                      onCommand(name)
                    }}
                    subtitle={description}
                    title={`/${name}`}
                  />
                ))
              : setting.options.map(({ label, current, control }, i) => (
                  <ListRow
                    checked={current}
                    disabled={change.isPending}
                    key={i}
                    onPress={() => {
                      setOpen(null)
                      onChange(control)
                    }}
                    title={label}
                  />
                ))}
          </Section>
        </ScrollView>
      )}
      <Row>
        {settings.map(({ label, value, options }) =>
          options.length === 0 ? (
            <Muted key={label}>{value}</Muted>
          ) : (
            <Ghost disabled={disabled} key={label} onPress={() => toggle(label)}>
              {value}
            </Ghost>
          ),
        )}
        {commands.length === 0 ? null : (
          <Ghost disabled={disabled} onPress={() => toggle("Commands")}>
            Commands
          </Ghost>
        )}
        {used === null ? null : <Muted>{used}</Muted>}
      </Row>
    </View>
  )
}

const styles = StyleSheet.create({ options: { maxHeight: 280 } })
