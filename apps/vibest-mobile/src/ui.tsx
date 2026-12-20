import { useLive } from "@vibest/app-api/context"
import type { ReactNode } from "react"
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native"

import { useTheme } from "./theme.ts"

export function StaleBanner() {
  const note = useLive((s) => s.note)
  const theme = useTheme()

  if (note === "") return null

  return (
    <View
      accessibilityRole="alert"
      style={[styles.banner, { backgroundColor: theme.muted, borderColor: theme.border }]}
    >
      <Text style={[styles.muted, { color: theme.warning }]}>{note}</Text>
      <Text style={[styles.muted, { color: theme.mutedForeground }]}>Showing what was last seen.</Text>
    </View>
  )
}

export function Screen({ children }: { children: ReactNode }) {
  const theme = useTheme()

  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
    >
      {children}
    </ScrollView>
  )
}

export function Title({ children }: { children: ReactNode }) {
  const theme = useTheme()

  return <Text style={[styles.title, { color: theme.foreground }]}>{children}</Text>
}

export function Body({ children }: { children: ReactNode }) {
  const theme = useTheme()

  return <Text style={[styles.body, { color: theme.foreground }]}>{children}</Text>
}

export function Muted({ children }: { children: ReactNode }) {
  const theme = useTheme()

  return <Text style={[styles.muted, { color: theme.mutedForeground }]}>{children}</Text>
}

export function Status({ children, tone }: { children: ReactNode; tone?: string }) {
  const theme = useTheme()

  const color =
    tone === "working" || tone === "info"
      ? theme.info
      : tone === "blocked" || tone === "warning"
        ? theme.warning
        : tone === "done" || tone === "success"
          ? theme.success
          : tone === "destructive" || tone === "error"
            ? theme.destructive
            : theme.mutedForeground

  return <Text style={[styles.muted, { color }]}>{children}</Text>
}

export function Card({ children, onPress, label }: { children: ReactNode; onPress?: () => void; label?: string }) {
  const theme = useTheme()
  const card = [styles.card, { backgroundColor: theme.card, borderColor: theme.border }]

  if (onPress === undefined) return <View style={card}>{children}</View>

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={card}>
      {children}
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
      accessibilityRole="button"
      accessibilityLabel={label ?? children}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, { backgroundColor: theme.primary, opacity: disabled ? 0.5 : 1 }]}
    >
      <Text style={[styles.buttonText, { color: theme.primaryForeground }]}>{children}</Text>
    </Pressable>
  )
}

export function Ghost({ children, onPress, disabled }: { children: string; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={children}
      disabled={disabled}
      onPress={onPress}
      style={[styles.ghost, { borderColor: theme.border, opacity: disabled ? 0.5 : 1 }]}
    >
      <Text style={[styles.body, { color: theme.foreground }]}>{children}</Text>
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
}: {
  label: string
  value: string
  onChange: (value: string) => void
  secret?: boolean
  placeholder?: string
  multiline?: boolean
}) {
  const theme = useTheme()

  return (
    <View style={styles.field}>
      <Muted>{label}</Muted>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={theme.mutedForeground}
        multiline={multiline}
        secureTextEntry={secret}
        style={[styles.input, { borderColor: theme.border, color: theme.foreground, backgroundColor: theme.muted }]}
        value={value}
      />
    </View>
  )
}

export function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>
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

  return (
    <View style={[styles.segment, { backgroundColor: theme.muted }]}>
      {options.map((option) => {
        const on = option.id === value

        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={option.label}
            key={option.id}
            onPress={() => onChange(option.id)}
            style={[styles.segmentItem, on ? { backgroundColor: theme.card } : null]}
          >
            <Text style={[styles.body, { color: theme.foreground, fontWeight: on ? "600" : "400" }]}>
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  banner: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 2 },
  screen: { padding: 16, gap: 12, paddingBottom: 32 },
  title: { fontSize: 22, fontWeight: "600" },
  body: { fontSize: 15 },
  muted: { fontSize: 13 },
  card: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 6 },
  button: { borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14, alignItems: "center" },
  buttonText: { fontSize: 15, fontWeight: "600" },
  ghost: { borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  field: { gap: 6 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  segment: { flexDirection: "row", borderRadius: 10, padding: 3, gap: 3 },
  segmentItem: { flex: 1, alignItems: "center", borderRadius: 8, paddingVertical: 8 },
})
