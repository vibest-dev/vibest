import type { Setting, useChat } from "@vibest/app-api/chat"
import {
  Button,
  Inline,
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Text,
} from "@vibest/ui"

type Chat = ReturnType<typeof useChat>

function SettingMenu({
  setting: { label, value, options },
  note,
  disabled,
  onChange,
}: {
  setting: Setting
  note: string | null
  disabled: boolean
  onChange: (control: Setting["options"][number]["control"]) => void
}) {
  if (options.length === 0)
    return (
      <Text size="xs" tone="muted">
        {value}
      </Text>
    )

  return (
    <Menu>
      <MenuTrigger disabled={disabled} render={<Button aria-label={label} size="xs" variant="ghost" />}>
        {value}
      </MenuTrigger>
      <MenuPopup align="start" side="top">
        <MenuGroup>
          {note === null ? null : <MenuGroupLabel>{note}</MenuGroupLabel>}
          <MenuRadioGroup value={options.findIndex(({ current }) => current)}>
            {options.map((option, i) => (
              <MenuRadioItem closeOnClick key={i} onClick={() => onChange(option.control)} value={i}>
                {option.label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  )
}

export function AgentControls({
  chat: { settings, note, used, commands, said, changing, change, choose },
  disabled,
}: {
  chat: Chat
  disabled: boolean
}) {
  return (
    <>
      {said.map((line, i) => (
        <Text key={i} role="status" size="xs" tone="muted">
          {line}
        </Text>
      ))}
      <Inline gap="xs" wrap>
        {settings.map((setting) => (
          <SettingMenu
            disabled={disabled || changing}
            key={setting.label}
            note={note}
            onChange={change}
            setting={setting}
          />
        ))}
        {commands.length === 0 ? null : (
          <Menu>
            <MenuTrigger disabled={disabled} render={<Button size="xs" variant="ghost" />}>
              Commands
            </MenuTrigger>
            <MenuPopup align="start" side="top">
              {commands.map(({ name, description }) => (
                <MenuItem key={name} onClick={() => choose(name)} title={description}>
                  /{name}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        )}
        {used === null ? null : (
          <Text size="xs" tone="muted">
            {used}
          </Text>
        )}
      </Inline>
    </>
  )
}
