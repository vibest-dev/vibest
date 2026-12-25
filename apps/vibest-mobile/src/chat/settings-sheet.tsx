import type { AgentChat } from "@vibest/app-api/chat"

import { harnessName } from "../marks.tsx"
import { Sheet } from "../sheet.tsx"
import { useTheme } from "../theme.ts"
import { ListRow, Section, tap, Txt } from "../ui.tsx"

const thousands = (tokens: number) => `${Math.round(tokens / 1000)}K`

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
  const { settings, fill, note } = chat
  const fixed = settings.every(({ options }) => options.length === 0)

  return (
    <Sheet onClose={onClose} open={open} tall title={harnessName(harness)}>
      {settings.map(({ label, value, options }) => (
        <Section key={label} title={label}>
          {options.length === 0 ? (
            <ListRow title={value} />
          ) : (
            options.map((option) => (
              <ListRow
                checked={option.current}
                key={option.label}
                onPress={() => {
                  tap()

                  if (!option.current) chat.change(option.control)
                }}
                title={option.label}
              />
            ))
          )}
        </Section>
      ))}
      {fill === null ? null : (
        <Section title="Context">
          <ListRow
            detail={`${fill.percent} %`}
            title={`${thousands(fill.tokens)} of ${thousands(fill.window)} tokens`}
          />
        </Section>
      )}
      {note === null && !fixed ? null : (
        <Txt color={theme.mutedForeground} kind="footnote">
          {note ?? `Change these in the terminal of ${harnessName(harness)}.`}
        </Txt>
      )}
    </Sheet>
  )
}
