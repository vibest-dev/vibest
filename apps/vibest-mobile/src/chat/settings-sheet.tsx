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
  const { settings, fill, becomesDefault } = chat
  const name = harnessName(harness)
  const fixed = settings.every(({ options }) => options.length === 0)

  return (
    <Sheet onClose={onClose} open={open} tall title={name}>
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
