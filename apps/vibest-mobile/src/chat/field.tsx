import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react"
import { Pressable, StyleSheet, TextInput, type TextInputInstance, View } from "react-native"

import { Icon, type IconName, ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { space, type, useTheme } from "../theme.ts"
import { press } from "../ui.tsx"
import { Surface } from "./surface.tsx"

const HIGHEST = 160

const KEYBOARD_GIVES_WITHIN = 60

function RoundButton({
  icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: IconName
  label: string
  onPress: () => void
  disabled?: boolean
}) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={4}
      onPress={() => {
        press()
        onPress()
      }}
      style={({ pressed }) => [
        styles.round,
        { backgroundColor: theme.tint, opacity: disabled ? 0.3 : pressed ? 0.7 : 1 },
      ]}
      testID="send-or-stop"
    >
      <Icon color={theme.onTint} name={icon} size={icon === ICONS.stop ? 15 : 18} />
    </Pressable>
  )
}

export function MessageField({
  label,
  placeholder,
  value,
  onChange,
  onSend,
  onStop,
  canSend,
  above,
  tools,
}: {
  label: string
  placeholder: string
  value: string
  onChange: (text: string) => void
  onSend: () => void
  onStop?: () => void
  canSend: boolean
  above?: ReactNode
  tools?: ReactNode
}) {
  const theme = useTheme()
  const input = useRef<TextInputInstance>(null)
  const [height, setHeight] = useState<number>()
  const [sending, setSending] = useState(false)
  const [empty, setEmpty] = useState(value === "")

  useEffect(() => {
    setEmpty(value === "")
    if (value === "") input.current?.clear()
  }, [value])

  const sendNow = useEffectEvent(() => {
    setSending(false)

    if (canSend) onSend()
  })

  useEffect(() => {
    if (!sending) return
    const timer = setTimeout(sendNow, KEYBOARD_GIVES_WITHIN)

    return () => clearTimeout(timer)
  }, [sending])

  const send = () => {
    if (!IOS) return onSend()
    input.current?.setSelection(value.length, value.length)
    setSending(true)
  }

  const button =
    onStop === undefined || canSend ? (
      <RoundButton disabled={!canSend} icon={ICONS.send} label="Send" onPress={send} />
    ) : (
      <RoundButton icon={ICONS.stop} label="Stop" onPress={onStop} />
    )

  return (
    <Surface>
      {above}
      <View style={tools === undefined ? styles.inline : null}>
        <TextInput
          accessibilityLabel={label}
          cursorColor={theme.tint}
          multiline
          onChangeText={onChange}
          onContentSizeChange={({ nativeEvent }) => setHeight(IOS ? undefined : nativeEvent.contentSize.height)}
          placeholder={placeholder}
          placeholderTextColor={theme.mutedForeground}
          ref={input}
          selectionColor={IOS ? undefined : theme.tint}
          style={[
            type.body,
            styles.input,
            tools === undefined ? styles.inputInline : null,
            {
              color: theme.foreground,
              lineHeight: undefined,
              minHeight: IOS && empty ? 1 : Math.min(height ?? 0, HIGHEST),
            },
          ]}
          testID="message"
          defaultValue={value}
        />
        {tools === undefined ? button : null}
      </View>
      {tools === undefined ? null : (
        <View style={styles.tools}>
          {tools}
          {button}
        </View>
      )}
    </Surface>
  )
}

const styles = StyleSheet.create({
  inline: { flexDirection: "row", alignItems: "flex-end", paddingRight: space.sm, paddingBottom: space.sm },
  input: {
    maxHeight: HIGHEST,
    paddingHorizontal: space.lg,
    paddingTop: 14,
    paddingBottom: 6,
    textAlignVertical: "top",
  },
  inputInline: { flex: 1, paddingBottom: 6 },
  tools: { flexDirection: "row", alignItems: "center", paddingLeft: space.xs, paddingRight: space.sm, minHeight: 48 },
  round: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
})
