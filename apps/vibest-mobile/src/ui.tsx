import { useLive } from "@vibest/app-api/context"
import { useRouter } from "expo-router"
import { Children, isValidElement, type ReactNode, useEffect, useState } from "react"
import {
  ActivityIndicator,
  type ColorValue,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  type TextProps,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native"
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { seenAgo } from "./computer-state.ts"
import { useComputers } from "./computers.ts"
import { press, success, tap } from "./haptics.ts"
import { Icon, type IconName, ICONS } from "./icon.tsx"
import { useNow } from "./now.ts"
import { IOS } from "./platform.ts"
import { CONNECT } from "./routes.ts"
import type { TypeKind } from "./theme-types.ts"
import { inlineCode, radius, READABLE_WIDTH, space, type Theme, type ToneName, type, useTheme } from "./theme.ts"
import { useWide } from "./wide.ts"

export { Segment } from "./segmented-picker"

export { press, success, tap }

const RAMPS: Readonly<Record<TypeKind, TextProps["dynamicTypeRamp"]>> = {
  title: "title3",
  text: "body",
  label: "body",
  prose: "body",
  code: "subheadline",
  small: "subheadline",
  group: "subheadline",
}

export function Txt({ kind = "text", color, style, ...rest }: TextProps & { kind?: TypeKind; color?: ColorValue }) {
  const theme = useTheme()
  const usual = kind === "small" || kind === "group" ? theme.mutedForeground : theme.foreground

  return <Text dynamicTypeRamp={RAMPS[kind]} style={[type[kind], { color: color ?? usual }, style]} {...rest} />
}

export function Coded({ children }: { children: string }) {
  const theme = useTheme()

  return children.split("`").map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <Text key={i} style={[inlineCode, { backgroundColor: theme.fill }]}>
        {part}
      </Text>
    ),
  )
}

export function Screen({
  children,
  form = false,
  reading = form,
  footer,
  fab,
  onRefresh,
}: {
  children: ReactNode
  form?: boolean
  reading?: boolean
  footer?: ReactNode
  fab?: FabProps
  onRefresh?: () => Promise<void>
}) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const [refreshing, setRefreshing] = useState(false)
  const [footerHeight, setFooterHeight] = useState(0)
  const [fabHeight, setFabHeight] = useState(FAB_HEIGHT)
  const Scroll = form ? KeyboardAwareScrollView : ScrollView
  const below = fab === undefined ? space.xxl : space.lg + Math.max(FAB_HEIGHT, fabHeight) + space.xxl
  const readable = useWide() !== null || reading

  const refresh = () => {
    setRefreshing(true)
    void onRefresh?.().finally(() => setRefreshing(false))
  }

  const scroll = (
    <Scroll
      contentContainerStyle={[
        styles.screen,
        readable ? styles.readable : null,
        { paddingBottom: IOS ? space.xxl : insets.bottom + below },
      ]}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh === undefined ? undefined : (
          <RefreshControl
            colors={IOS ? undefined : [theme.tint]}
            onRefresh={refresh}
            progressBackgroundColor={IOS ? undefined : theme.raised}
            refreshing={refreshing}
          />
        )
      }
      style={{ backgroundColor: theme.background }}
      {...(form ? { bottomOffset: Math.max(0, footerHeight - insets.bottom) + space.xxl } : null)}
    >
      {children}
    </Scroll>
  )

  if (footer === undefined) {
    return (
      <>
        {scroll}
        {fab === undefined || IOS ? null : (
          <Fab {...fab} onHeight={(height) => setFabHeight(Math.max(FAB_HEIGHT, height))} />
        )}
      </>
    )
  }

  return (
    <>
      {scroll}
      <KeyboardStickyView
        offset={{ opened: insets.bottom }}
        onLayout={({ nativeEvent }) => setFooterHeight(nativeEvent.layout.height)}
        style={[styles.footer, { backgroundColor: theme.background, paddingBottom: insets.bottom + space.sm }]}
      >
        {footer}
      </KeyboardStickyView>
    </>
  )
}

interface FabProps {
  readonly icon: IconName
  readonly label: string
  readonly onPress: () => void
  readonly disabled?: boolean
}

const FAB_HEIGHT = 56

function Fab({
  icon,
  label,
  onPress,
  disabled,
  onHeight,
}: FabProps & { readonly onHeight?: (height: number) => void }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const text = disabled ? theme.mutedForeground : theme.onTint

  return (
    <View
      onLayout={onHeight === undefined ? undefined : ({ nativeEvent }) => onHeight(nativeEvent.layout.height)}
      style={[
        styles.fab,
        { backgroundColor: disabled ? theme.background : theme.tint, bottom: insets.bottom + space.lg },
      ]}
    >
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ disabled: disabled === true }}
        android_ripple={{ color: theme.pressed }}
        disabled={disabled}
        onPress={() => {
          tap()
          onPress()
        }}
        style={[styles.fabInner, disabled ? { backgroundColor: theme.fill } : null]}
        testID="fab"
      >
        <Icon color={text} name={icon} size={24} />
        <Txt color={text} kind="label">
          {label}
        </Txt>
      </Pressable>
    </View>
  )
}

export function Title({ children }: { children: ReactNode }) {
  return (
    <Txt accessibilityRole="header" kind="title">
      {children}
    </Txt>
  )
}

export function Note({ children }: { children: ReactNode }) {
  return (
    <Txt color={useTheme().mutedForeground} style={styles.note}>
      {children}
    </Txt>
  )
}

const BRIEF = 800

export const useAfter = (ms: number): boolean => {
  const [over, setOver] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setOver(true), ms)

    return () => clearTimeout(timer)
  }, [ms])

  return over
}

function AfterAWhile({ children }: { children: ReactNode }) {
  return useAfter(BRIEF) ? children : null
}

export function StaleBanner({ environmentId }: { environmentId?: string }) {
  const router = useRouter()
  const { lastAnswer } = useComputers()
  const now = useNow()

  const down = useLive((state) => {
    if (environmentId !== undefined)
      return state.environments.find((each) => each.environmentId === environmentId && each.status !== "connected")

    return state.note === "" ? undefined : state.environments[0]
  })

  if (down === undefined) return null

  const seen = lastAnswer(down.environmentId)
  const old = seen === null ? "" : `Showing what was last seen ${seenAgo(seen, now)}.`

  if (down.status === "connecting")
    return (
      <AfterAWhile>
        <Callout icon={ICONS.retry} text={old} title={`Connecting to ${down.name}`} tone="idle" />
      </AfterAWhile>
    )

  if (down.status === "needs_login")
    return (
      <Callout
        action={{ label: "Sign in", onPress: () => router.push(CONNECT) }}
        icon={ICONS.signedOut}
        text={old}
        title={`Signed out of ${down.name}`}
      />
    )

  return <Callout icon={ICONS.asleep} text={old} title={down.why ?? `${down.name} is offline`} tone="idle" />
}

export function Callout({
  icon,
  title,
  text,
  tone = "needs-you",
  action,
}: {
  icon: IconName
  title: string
  text?: string
  tone?: ToneName
  action?: { readonly label: string; readonly onPress: () => void }
}) {
  const theme = useTheme()
  const colors = theme.tones[tone]

  return (
    <View accessibilityRole="alert" style={[styles.callout, { backgroundColor: colors.fill }]}>
      <Icon color={colors.text} name={icon} size={20} />
      <View style={styles.fill}>
        <Txt kind="label">
          <Coded>{title}</Coded>
        </Txt>
        {text === undefined || text === "" ? null : (
          <Txt kind="small">
            <Coded>{text}</Coded>
          </Txt>
        )}
      </View>
      {action === undefined ? null : (
        <Button kind="secondary" onPress={action.onPress} small>
          {action.label}
        </Button>
      )}
    </View>
  )
}

export function EmptyState({
  icon,
  title,
  text,
  children,
}: {
  icon: IconName
  title: string
  text?: string
  children?: ReactNode
}) {
  const theme = useTheme()

  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: theme.fill }]}>
        <Icon color={theme.mutedForeground} name={icon} size={28} />
      </View>
      <Txt accessibilityRole="header" kind="title" style={styles.centered}>
        {title}
      </Txt>
      {text === undefined ? null : (
        <Txt color={theme.mutedForeground} style={styles.centered}>
          <Coded>{text}</Coded>
        </Txt>
      )}
      {children}
    </View>
  )
}

export function Loading({ label = "Loading" }: { label?: string }) {
  const theme = useTheme()

  return (
    <View accessibilityLabel={label} accessible style={styles.loading}>
      <ActivityIndicator color={IOS ? undefined : theme.tint} size={IOS ? "small" : "large"} />
    </View>
  )
}

export function Section({
  title,
  footer,
  inset = space.lg,
  bare = false,
  children,
}: {
  title?: string
  footer?: ReactNode
  inset?: number
  bare?: boolean
  children: ReactNode
}) {
  const theme = useTheme()
  const rows = bare ? [] : Children.toArray(children)

  return (
    <View style={styles.section}>
      {title === undefined ? null : (
        <View style={styles.sectionHead}>
          <Txt accessibilityRole="header" kind="group" style={styles.fill}>
            {title}
          </Txt>
        </View>
      )}
      {bare ? children : null}
      {rows.length === 0 ? null : (
        <View style={[styles.group, { backgroundColor: theme.card, borderColor: theme.separator }]}>
          {rows.map((row, i) => (
            <View key={isValidElement(row) ? row.key : i}>
              {i > 0 ? (
                <View style={[styles.separator, { backgroundColor: theme.separator, marginLeft: inset }]} />
              ) : null}
              {row}
            </View>
          ))}
        </View>
      )}
      {footer === undefined ? null : (
        <Txt kind="small" style={styles.sectionFooter}>
          {footer}
        </Txt>
      )}
    </View>
  )
}

export const ICON_ROW_INSET = space.lg + 28 + space.md

export const MARK_ROW_INSET = space.lg + 36 + space.md

export function RowIcon({ name, color }: { name: IconName; color?: ColorValue }) {
  const theme = useTheme()

  return (
    <View style={styles.rowIcon}>
      <Icon color={color ?? theme.mutedForeground} name={name} size={22} />
    </View>
  )
}

export function RowPress({
  children,
  onPress,
  label,
  says,
  checked,
  chosen,
  disabled,
  testID,
}: {
  children: ReactNode
  onPress: () => void
  label: string
  says?: readonly (string | undefined)[]
  checked?: boolean
  chosen?: boolean
  disabled?: boolean
  testID?: string
}) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled === true }}
      android_ripple={{ color: theme.pressed }}
      aria-selected={checked === true || chosen === true}
      aria-valuetext={says?.filter(Boolean).join(", ")}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        chosen ? { backgroundColor: theme.tintFill } : null,
        disabled ? styles.disabled : null,
        pressed && IOS ? { backgroundColor: theme.pressed } : null,
      ]}
      testID={testID}
    >
      {children}
    </Pressable>
  )
}

const LARGE_TEXT = 1.5

export const useLargeText = (): boolean => useWindowDimensions().fontScale >= LARGE_TEXT

export function ListRow({
  title,
  subtitle,
  detail,
  leading,
  children,
  onPress,
  label,
  tone,
  chevron,
  checked,
  chosen,
  disabled,
  trailing,
  lines = 2,
  testID,
}: {
  title: string
  subtitle?: string
  detail?: string
  leading?: ReactNode
  children?: ReactNode
  onPress?: () => void
  label?: string
  tone?: ToneName
  chevron?: boolean
  checked?: boolean
  chosen?: boolean
  disabled?: boolean
  trailing?: ReactNode
  lines?: number
  testID?: string
}) {
  const theme = useTheme()
  const largeText = useLargeText()
  const color = tone === undefined ? theme.foreground : theme.tones[tone].text
  const limit = onPress === undefined || largeText ? undefined : lines

  const value =
    detail === undefined ? null : (
      <Txt kind="small" numberOfLines={largeText ? undefined : 1} style={largeText ? undefined : styles.detail}>
        {detail}
      </Txt>
    )

  const content = (
    <>
      {leading}
      <View style={styles.rowText}>
        <Txt color={color} numberOfLines={limit}>
          {title}
        </Txt>
        {subtitle === undefined || subtitle === "" ? null : (
          <Txt kind="small" numberOfLines={limit}>
            {subtitle}
          </Txt>
        )}
        {largeText ? value : null}
        {children}
      </View>
      {largeText ? null : value}
      {trailing}
      {checked ? <Icon color={theme.tint} name={ICONS.check} size={20} /> : null}
      {chevron && IOS ? <Icon color={theme.faint} name={ICONS.chevron} size={13} /> : null}
    </>
  )

  if (onPress === undefined) {
    return (
      <View style={styles.row} testID={testID}>
        {content}
      </View>
    )
  }

  return (
    <RowPress
      checked={checked}
      chosen={chosen}
      disabled={disabled}
      label={label ?? title}
      onPress={onPress}
      says={label === undefined || label === title ? [subtitle, detail] : undefined}
      testID={testID}
    >
      {content}
    </RowPress>
  )
}

export type ButtonKind = "primary" | "secondary" | "plain"

interface ButtonColors {
  readonly back: ColorValue
  readonly text: ColorValue
}

const buttonColors = (theme: Theme, kind: ButtonKind): ButtonColors => {
  if (kind === "primary") return { back: theme.tint, text: theme.onTint }

  if (kind === "secondary") return { back: theme.tintFill, text: theme.onTintFill }

  return { back: "transparent", text: theme.tint }
}

export function Button({
  children,
  onPress,
  disabled,
  busy,
  label,
  kind = "primary",
  icon,
  small,
  testID,
}: {
  children: string
  onPress: () => void
  disabled?: boolean
  busy?: boolean
  label?: string
  kind?: ButtonKind
  icon?: IconName
  small?: boolean
  testID?: string
}) {
  const theme = useTheme()

  const colors = disabled
    ? { back: kind === "plain" ? "transparent" : theme.fill, text: theme.mutedForeground }
    : buttonColors(theme, kind)

  const off = disabled === true || busy === true

  return (
    <View style={[styles.button, { backgroundColor: colors.back }]}>
      <Pressable
        accessibilityLabel={label ?? children}
        accessibilityRole="button"
        accessibilityState={{ disabled: off, busy: busy === true }}
        android_ripple={{ color: theme.pressed }}
        disabled={off}
        onPress={() => {
          tap()
          onPress()
        }}
        style={({ pressed }) => [
          styles.buttonInner,
          small ? styles.buttonSmall : null,
          pressed && IOS ? styles.pressed : null,
        ]}
        testID={testID}
      >
        {busy ? <ActivityIndicator color={colors.text} size="small" /> : null}
        {icon === undefined || busy ? null : <Icon color={colors.text} name={icon} size={small ? 16 : 19} />}
        <Txt color={colors.text} kind="label" style={styles.buttonText}>
          {children}
        </Txt>
      </Pressable>
    </View>
  )
}

export function IconButton({
  name,
  label,
  onPress,
  color,
  size = 22,
  disabled,
  testID,
}: {
  name: IconName
  label: string
  onPress: () => void
  color?: ColorValue
  size?: number
  disabled?: boolean
  testID?: string
}) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled === true }}
      android_ripple={{ color: theme.pressed, borderless: true, radius: 22 }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        disabled ? styles.disabled : null,
        pressed && IOS ? styles.pressed : null,
      ]}
      testID={testID}
    >
      <Icon color={disabled ? theme.mutedForeground : (color ?? theme.foreground)} name={name} size={size} />
    </Pressable>
  )
}

export function Chip({
  children,
  selected,
  onPress,
  leading,
  trailing,
  label,
  disabled,
  testID,
}: {
  children: string
  selected?: boolean
  onPress: () => void
  leading?: ReactNode
  trailing?: ReactNode
  label?: string
  disabled?: boolean
  testID?: string
}) {
  const theme = useTheme()

  return (
    <View
      style={[
        styles.chip,
        selected
          ? { backgroundColor: theme.tintFill, borderColor: "transparent" }
          : { backgroundColor: "transparent", borderColor: theme.separator },
      ]}
    >
      <Pressable
        accessibilityLabel={label ?? children}
        accessibilityRole="button"
        accessibilityState={{ disabled: disabled === true, selected: selected === true }}
        android_ripple={{ color: theme.pressed }}
        disabled={disabled}
        onPress={() => {
          tap()
          onPress()
        }}
        style={({ pressed }) => [
          styles.chipInner,
          disabled ? styles.disabled : null,
          pressed && IOS ? styles.pressed : null,
        ]}
        testID={testID}
      >
        {leading}
        {selected && leading === undefined ? <Icon color={theme.onTintFill} name={ICONS.check} size={15} /> : null}
        <Txt color={selected ? theme.onTintFill : theme.foreground} kind="label" numberOfLines={1}>
          {children}
        </Txt>
        {trailing}
      </Pressable>
    </View>
  )
}

export function Field({
  label,
  value,
  onChange,
  placeholder,
  multiline,
  url,
  prose,
  autoFocus,
  testID,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  multiline?: boolean
  url?: boolean
  prose?: boolean
  autoFocus?: boolean
  testID?: string
}) {
  const theme = useTheme()

  return (
    <TextInput
      accessibilityLabel={label}
      autoCapitalize={prose ? "sentences" : "none"}
      autoCorrect={prose === true}
      autoFocus={autoFocus}
      clearButtonMode={multiline ? "never" : "while-editing"}
      cursorColor={theme.tint}
      keyboardType={url ? "url" : "default"}
      multiline={multiline}
      onChangeText={onChange}
      placeholder={placeholder ?? label}
      placeholderTextColor={theme.faint}
      selectionColor={IOS ? undefined : theme.tint}
      style={[styles.input, type.text, multiline ? styles.inputTall : null, { color: theme.foreground }]}
      testID={testID}
      textContentType={url ? "URL" : "none"}
      value={value}
    />
  )
}

const MORE = 50

export const useSome = <T,>(items: readonly T[], few: number): readonly [readonly T[], ReactNode] => {
  const [shown, setShown] = useState(few)
  const left = items.length - shown

  return [
    items.slice(0, shown),
    left <= 0 ? null : <ListRow onPress={() => setShown(shown + MORE)} title={`Show ${Math.min(left, MORE)} more`} />,
  ]
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  centered: { textAlign: "center" },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.55 },
  readable: { maxWidth: READABLE_WIDTH, alignSelf: "center" },
  screen: { width: "100%", paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.xl },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    width: "100%",
    maxWidth: READABLE_WIDTH,
    alignSelf: "center",
  },
  fab: { position: "absolute", right: space.lg, borderRadius: 16, overflow: "hidden" },
  fabInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: FAB_HEIGHT,
    paddingLeft: space.lg,
    paddingRight: 20,
  },
  note: { textAlign: "center", paddingHorizontal: space.lg, paddingVertical: space.xl },
  callout: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    borderRadius: radius.group,
    borderCurve: "continuous",
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  empty: { alignItems: "center", gap: space.sm, paddingHorizontal: space.xl, paddingVertical: 56 },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: space.sm,
  },
  loading: { alignItems: "center", justifyContent: "center", paddingVertical: 48 },
  section: { gap: space.sm },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.lg },
  sectionFooter: { paddingHorizontal: space.lg },
  group: {
    borderRadius: radius.group,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  separator: { height: StyleSheet.hairlineWidth },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: IOS ? 48 : 56,
    paddingVertical: IOS ? 11 : space.md,
    paddingHorizontal: space.lg,
  },
  rowIcon: { width: 28, alignItems: "center" },
  rowText: { flex: 1, gap: 2 },
  detail: { flexShrink: 0, maxWidth: "45%" },
  button: { borderRadius: 26, overflow: "hidden" },
  buttonInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    minHeight: IOS ? 50 : 52,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  buttonSmall: { minHeight: 44, paddingHorizontal: space.lg },
  buttonText: { flexShrink: 1, textAlign: "center" },
  iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  chip: {
    borderRadius: IOS ? radius.pill : 10,
    borderWidth: IOS ? StyleSheet.hairlineWidth : 1,
    overflow: "hidden",
    alignSelf: "flex-start",
  },
  chipInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  input: { minHeight: IOS ? 48 : 56, paddingHorizontal: space.lg, paddingVertical: space.md },
  inputTall: { minHeight: 96, textAlignVertical: "top" },
})
