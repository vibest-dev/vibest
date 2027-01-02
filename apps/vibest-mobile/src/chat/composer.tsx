import type { AgentChat } from "@vibest/app-api/chat"
import type { Conversation } from "@vibest/app-api/conversation"
import { useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"

import { Icon } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { space, useTheme } from "../theme.ts"
import { IconButton, tap, Txt } from "../ui.tsx"
import { AttachmentStrip, AttachSheet } from "./attachments.tsx"
import { MessageField } from "./field.tsx"
import { ContextRing } from "./ring.tsx"
import { SettingsSheet } from "./settings-sheet.tsx"
import { Surface } from "./surface.tsx"

const MOST = 6

function Commands({ chat }: { chat: AgentChat }) {
  const theme = useTheme()
  const typed = /^\/(\S*)$/.exec(chat.draft.text)?.[1]?.toLowerCase()

  const found =
    typed === undefined ? [] : chat.commands.filter(({ name }) => name.toLowerCase().includes(typed)).slice(0, MOST)

  if (found.length === 0) return null

  return (
    <Surface>
      {found.map(({ name, description }) => (
        <Pressable
          accessibilityLabel={`Command ${name}: ${description}`}
          accessibilityRole="button"
          android_ripple={{ color: theme.pressed }}
          key={name}
          onPress={() => {
            tap()
            chat.write(`/${name} `)
          }}
          style={({ pressed }) => [styles.command, pressed && IOS ? { backgroundColor: theme.pressed } : null]}
        >
          <Txt>/{name}</Txt>
          <Txt kind="small" numberOfLines={1} style={styles.about}>
            {description}
          </Txt>
        </Pressable>
      ))}
    </Surface>
  )
}

export function Composer({
  chat,
  conversation,
  title,
  harness,
  connected,
  onSent,
  onStop,
}: {
  chat: AgentChat
  conversation: Conversation
  title: string
  harness: string
  connected: boolean
  onSent: () => void
  onStop: () => void
}) {
  const theme = useTheme()
  const [sheet, setSheet] = useState<"attach" | "settings" | null>(null)
  const { draft, settings, fill } = chat
  const written = draft.text.trim() !== "" || draft.files.length > 0
  const empty = conversation.transcript !== null && conversation.rows.length === 0
  const chosen = settings.flatMap(({ value }) => value ?? []).join(" · ") || (settings[0]?.label ?? "")
  const hasEffort = settings.some(({ label }) => label === "Effort")

  const canOpenSettings =
    chat.missing !== null || settings.some(({ options }) => options.some(({ current }) => !current))

  return (
    <>
      <Commands chat={chat} />
      {chat.rewording ? (
        <Surface>
          <View style={styles.rewording}>
            <Txt kind="small" style={styles.about}>
              Sending goes on from this message. Files stay as they are.
            </Txt>
            <IconButton label="Stop editing" name="x" onPress={chat.dropReword} size={15} />
          </View>
        </Surface>
      ) : null}
      <MessageField
        above={<AttachmentStrip files={draft.files} onRemove={chat.detach} />}
        canSend={written && connected && !chat.resending}
        label={`Message ${title}`}
        onChange={chat.write}
        onSend={() => {
          chat.submit()
          onSent()
        }}
        placeholder={empty ? "Ask, or describe a task" : "Send a follow-up"}
        tools={
          <>
            {chat.rewording ? null : (
              <IconButton
                label="Add photos or files"
                name="plus"
                onPress={() => setSheet("attach")}
                testID="add-files"
              />
            )}
            <View style={[styles.settings, chat.rewording && styles.alone]}>
              {chosen === "" ? null : canOpenSettings ? (
                <Pressable
                  accessibilityHint={hasEffort ? "Changes the model and the effort" : "Changes the model"}
                  accessibilityLabel={chosen}
                  accessibilityRole="button"
                  onPress={() => {
                    tap()
                    setSheet("settings")
                  }}
                  style={({ pressed }) => [styles.setting, { opacity: pressed || chat.changing ? 0.55 : 1 }]}
                  testID="settings"
                >
                  <Txt color={theme.mutedForeground} numberOfLines={1} style={styles.chosen}>
                    {chosen}
                  </Txt>
                  <Icon color={theme.faint} name="unfold" size={12} />
                </Pressable>
              ) : (
                <View style={styles.setting}>
                  <Txt color={theme.mutedForeground} numberOfLines={1} style={styles.chosen}>
                    {chosen}
                  </Txt>
                </View>
              )}
            </View>
            {fill === null ? null : <ContextRing fill={fill} onPress={() => setSheet("settings")} />}
          </>
        }
        value={draft.text}
        {...(conversation.busy && connected && { onStop })}
      />
      <AttachSheet
        onChosen={chat.attach}
        onClose={() => setSheet(null)}
        onFailed={chat.tell}
        open={sheet === "attach"}
      />
      <SettingsSheet chat={chat} harness={harness} onClose={() => setSheet(null)} open={sheet === "settings"} />
    </>
  )
}

const styles = StyleSheet.create({
  command: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44, paddingHorizontal: space.lg },
  about: { flex: 1 },
  rewording: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingLeft: space.lg },
  settings: { flex: 1, flexDirection: "row" },
  alone: { paddingLeft: space.md },
  setting: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, flexShrink: 1 },
  chosen: { flexShrink: 1 },
})
