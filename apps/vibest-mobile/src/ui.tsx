import { Host, Picker, Text as SwiftText } from "@expo/ui/swift-ui"
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers"
import { useLive } from "@vibest/app-api/context"
import * as Haptics from "expo-haptics"
import { Children, type ReactNode } from "react"
import { type ColorValue, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native"

import { Icon } from "./icon.tsx"
import { GLASS, IOS } from "./platform.ts"
import { type Theme, useTheme } from "./theme.ts"

const RADIUS = GLASS ? 26 : IOS ? 10 : 16

export const tap = () => {
  if (Platform.OS !== "web") void Haptics.selectionAsync()
}

export const success = () => {
  if (Platform.OS !== "web") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
}

export const toneColor = (theme: Theme, tone: string | undefined): ColorValue =>
  tone === "working" || tone === "info"
    ? theme.info
    : tone === "blocked" || tone === "warning"
      ? theme.warning
      : tone === "done" || tone === "success"
        ? theme.success
        : tone === "destructive" || tone === "error"
          ? theme.destructive
          : theme.mutedForeground

export function StaleBanner() {
  const note = useLive((s) => s.note)
  const theme = useTheme()

  if (note === "") return null

  return (
    <View accessibilityRole="alert" style={[styles.banner, { backgroundColor: theme.card }]}>
      <Icon color={theme.warning} name={{ ios: "wifi.exclamationmark", android: "wifi_off", web: "wifi_off" }} />
      <View style={styles.fill}>
        <Text style={[styles.subhead, { color: theme.foreground }]}>{note}</Text>
        <Text style={[styles.footnote, { color: theme.mutedForeground }]}>Showing what was last seen.</Text>
      </View>
    </View>
  )
}

export function Screen({ children }: { children: ReactNode }) {
  const theme = useTheme()

  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="interactive"
      style={{ backgroundColor: theme.background }}
    >
      {children}
    </ScrollView>
  )
}

export function Title({ children }: { children: ReactNode }) {
  const theme = useTheme()

  return (
    <Text accessibilityRole="header" style={[styles.title, { color: theme.foreground }]}>
      {children}
    </Text>
  )
}

export function Body({ children, tone }: { children: ReactNode; tone?: string }) {
  const theme = useTheme()

  return (
    <Text style={[styles.body, { color: tone === undefined ? theme.foreground : toneColor(theme, tone) }]}>
      {children}
    </Text>
  )
}

export function Muted({ children }: { children: ReactNode }) {
  const theme = useTheme()

  return <Text style={[styles.subhead, { color: theme.mutedForeground }]}>{children}</Text>
}

export function Note({ children }: { children: ReactNode }) {
  const theme = useTheme()

  return <Text style={[styles.note, { color: theme.mutedForeground }]}>{children}</Text>
}

export function Status({ children, tone }: { children: ReactNode; tone?: string }) {
  const theme = useTheme()
  const color = toneColor(theme, tone)

  return (
    <View style={styles.status}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.subhead, { color }]}>{children}</Text>
    </View>
  )
}

export function Section({ title, footer, children }: { title?: string; footer?: ReactNode; children: ReactNode }) {
  const theme = useTheme()
  const rows = Children.toArray(children)

  return (
    <View style={styles.section}>
      {title === undefined ? null : (
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.mutedForeground }]}>
          {IOS ? title.toUpperCase() : title}
        </Text>
      )}
      {rows.length === 0 ? null : (
        <View style={[styles.group, { backgroundColor: theme.card }]}>
          {rows.map((row, i) => (
            <View key={i}>
              {i === 0 ? null : <View style={[styles.separator, { backgroundColor: theme.separator }]} />}
              {row}
            </View>
          ))}
        </View>
      )}
      {footer === undefined ? null : (
        <Text style={[styles.sectionFooter, { color: theme.mutedForeground }]}>{footer}</Text>
      )}
    </View>
  )
}

export function ListRow({
  title,
  subtitle,
  detail,
  children,
  onPress,
  label,
  tone,
  chevron,
  checked,
  disabled,
  trailing,
}: {
  title: string
  subtitle?: string
  detail?: string
  children?: ReactNode
  onPress?: () => void
  label?: string
  tone?: string
  chevron?: boolean
  checked?: boolean
  disabled?: boolean
  trailing?: ReactNode
}) {
  const theme = useTheme()
  const color = tone === undefined ? theme.foreground : tone === "tint" ? theme.tint : toneColor(theme, tone)

  const content = (
    <>
      <View style={styles.rowText}>
        <Text numberOfLines={2} style={[styles.body, { color }]}>
          {title}
        </Text>
        {subtitle === undefined || subtitle === "" ? null : (
          <Text numberOfLines={2} style={[styles.subhead, { color: theme.mutedForeground }]}>
            {subtitle}
          </Text>
        )}
        {children}
      </View>
      {detail === undefined ? null : <Text style={[styles.body, { color: theme.mutedForeground }]}>{detail}</Text>}
      {trailing}
      {checked ? <Icon color={theme.tint} name={{ ios: "checkmark", android: "check", web: "check" }} /> : null}
      {chevron && IOS ? (
        <Icon
          color={theme.faint}
          name={{ ios: "chevron.right", android: "chevron_right", web: "chevron_right" }}
          size={14}
        />
      ) : null}
    </>
  )

  if (onPress === undefined) return <View style={styles.row}>{content}</View>

  return (
    <Pressable
      accessibilityLabel={label ?? title}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled === true, selected: checked === true }}
      android_ripple={{ color: theme.pressed }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && IOS ? { backgroundColor: theme.pressed } : null]}
    >
      {content}
    </Pressable>
  )
}

export function Button({
  children,
  onPress,
  disabled,
  label,
}: {
  children: string
  onPress: () => void
  disabled?: boolean
  label?: string
}) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityLabel={label ?? children}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: theme.tint, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 },
      ]}
    >
      <Text style={[styles.buttonText, { color: theme.onTint }]}>{children}</Text>
    </Pressable>
  )
}

export function Ghost({ children, onPress, disabled }: { children: string; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityLabel={children}
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.ghost, { opacity: disabled ? 0.4 : pressed ? 0.5 : 1 }]}
    >
      <Text style={[styles.body, { color: theme.tint }]}>{children}</Text>
    </Pressable>
  )
}

export function Field({
  label,
  value,
  onChange,
  secret,
  placeholder,
  multiline,
  url,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  secret?: boolean
  placeholder?: string
  multiline?: boolean
  url?: boolean
}) {
  const theme = useTheme()

  return (
    <TextInput
      accessibilityLabel={label}
      autoCapitalize="none"
      autoCorrect={false}
      clearButtonMode="while-editing"
      keyboardType={url ? "url" : "default"}
      multiline={multiline}
      onChangeText={onChange}
      placeholder={placeholder ?? label}
      placeholderTextColor={theme.faint}
      secureTextEntry={secret}
      style={[styles.input, { color: theme.foreground }]}
      textContentType={secret ? "password" : url ? "URL" : "none"}
      value={value}
    />
  )
}

export function Row({ children }: { children: ReactNode }) {
  return <View style={styles.inline}>{children}</View>
}

export function Segment({
  options,
  value,
  onChange,
}: {
  options: readonly { id: string; label: string }[]
  value: string
  onChange: (id: string) => void
}) {
  const theme = useTheme()

  if (IOS) {
    return (
      <Host matchContents={{ vertical: true }} style={styles.picker}>
        <Picker
          modifiers={[pickerStyle("segmented")]}
          onSelectionChange={(id: string) => onChange(id)}
          selection={value}
        >
          {options.map((option) => (
            <SwiftText key={option.id} modifiers={[tag(option.id)]}>
              {option.label}
            </SwiftText>
          ))}
        </Picker>
      </Host>
    )
  }

  return (
    <View accessibilityRole="tablist" style={[styles.segment, { borderColor: theme.separator }]}>
      {options.map((option) => {
        const on = option.id === value

        return (
          <Pressable
            accessibilityLabel={option.label}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            key={option.id}
            onPress={() => {
              tap()
              onChange(option.id)
            }}
            style={[styles.segmentItem, on ? { backgroundColor: theme.fill } : null]}
          >
            <Text style={[styles.subhead, { color: theme.foreground, fontWeight: on ? "600" : "400" }]}>
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  banner: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: RADIUS, padding: 12 },
  screen: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40, gap: 24 },
  title: { fontSize: 22, fontWeight: "700", lineHeight: 28 },
  body: { fontSize: 17, lineHeight: 22 },
  subhead: { fontSize: 15, lineHeight: 20 },
  footnote: { fontSize: 13, lineHeight: 18 },
  note: { fontSize: 15, lineHeight: 20, textAlign: "center", paddingHorizontal: 16, paddingVertical: 24 },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  section: { gap: 6 },
  sectionTitle: { fontSize: 13, lineHeight: 18, paddingHorizontal: 16 },
  sectionFooter: { fontSize: 13, lineHeight: 18, paddingHorizontal: 16 },
  group: { borderRadius: RADIUS, overflow: "hidden" },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingVertical: 11,
    paddingHorizontal: 16,
  },
  rowText: { flex: 1, gap: 2 },
  button: { borderRadius: 999, minHeight: 50, paddingHorizontal: 20, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 17, fontWeight: "600" },
  ghost: { minHeight: 44, justifyContent: "center", alignItems: "center", paddingHorizontal: 12 },
  input: { fontSize: 17, minHeight: 44, paddingHorizontal: 16, paddingVertical: 11 },
  inline: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  picker: { alignSelf: "stretch" },
  segment: { flexDirection: "row", borderRadius: 999, borderWidth: 1, overflow: "hidden" },
  segmentItem: { flex: 1, alignItems: "center", paddingVertical: 8 },
})
