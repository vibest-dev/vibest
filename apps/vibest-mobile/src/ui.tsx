import { useLive } from "@vibest/app-api/context"
import { ago } from "@vibest/state/automations"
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

import { useComputers } from "./computers.ts"
import { press, success, tap } from "./haptics.ts"
import { Icon, type IconName, ICONS } from "./icon.tsx"
import { StatusDot } from "./marks.tsx"
import { useOwnText } from "./own-text.ts"
import { IOS } from "./platform.ts"
import { CONNECT } from "./routes.ts"
import type { TypeKind } from "./theme-types.ts"
import { radius, READABLE_WIDTH, space, type Theme, type ToneName, type, useTheme } from "./theme.ts"

export { Segment } from "./segmented-picker"

export { press, success, tap }

const RAMPS: Readonly<Record<TypeKind, TextProps["dynamicTypeRamp"]>> = {
  largeTitle: "largeTitle",
  title: "title2",
  title3: "title3",
  headline: "headline",
  body: "body",
  callout: "callout",
  subhead: "subheadline",
  footnote: "footnote",
  caption: "caption1",
  mono: "footnote",
}

const TONES = new Map<string, ToneName>([
  ["working", "working"],
  ["info", "working"],
  ["blocked", "needs-you"],
  ["warning", "needs-you"],
  ["done", "done"],
  ["success", "done"],
  ["error", "error"],
  ["destructive", "error"],
])

const toneNamed = (tone: string | undefined): ToneName => TONES.get(tone ?? "") ?? "idle"

export const toneColor = (theme: Theme, tone: string | undefined): ColorValue => theme.tones[toneNamed(tone)].text

export function Txt({ kind = "body", color, style, ...rest }: TextProps & { kind?: TypeKind; color?: ColorValue }) {
  const theme = useTheme()

  return (
    <Text dynamicTypeRamp={RAMPS[kind]} style={[type[kind], { color: color ?? theme.foreground }, style]} {...rest} />
  )
}

export function Coded({ children }: { children: string }) {
  const theme = useTheme()

  return children.split("`").map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <Text key={i} style={[styles.code, { backgroundColor: theme.fill }]}>
        {part}
      </Text>
    ),
  )
}

export function Screen({
  children,
  form = false,
  footer,
  fab,
  onRefresh,
}: {
  children: ReactNode
  form?: boolean
  footer?: ReactNode
  fab?: FabProps
  onRefresh?: () => Promise<void>
}) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const [refreshing, setRefreshing] = useState(false)
  const [footerHeight, setFooterHeight] = useState(0)
  const Scroll = form ? KeyboardAwareScrollView : ScrollView
  const below = fab === undefined ? space.xxl : UNDER_THE_FAB

  const refresh = () => {
    setRefreshing(true)
    void onRefresh?.().finally(() => setRefreshing(false))
  }

  const scroll = (
    <Scroll
      contentContainerStyle={[styles.screen, { paddingBottom: IOS ? space.xxl : insets.bottom + below }]}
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
        {fab === undefined || IOS ? null : <Fab {...fab} />}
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
}

const UNDER_THE_FAB = 96

function Fab({ icon, label, onPress }: FabProps) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()

  return (
    <View style={[styles.fab, { backgroundColor: theme.tint, bottom: insets.bottom + space.lg }]}>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        android_ripple={{ color: theme.pressed }}
        onPress={() => {
          tap()
          onPress()
        }}
        style={styles.fabInner}
        testID="fab"
      >
        <Icon color={theme.onTint} name={icon} size={24} />
        <Txt color={theme.onTint} kind="subhead" style={styles.strong}>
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

export function Body({ children, tone }: { children: ReactNode; tone?: string }) {
  const theme = useTheme()

  return <Txt color={tone === undefined ? theme.foreground : toneColor(theme, tone)}>{children}</Txt>
}

export function Muted({ children }: { children: ReactNode }) {
  return (
    <Txt color={useTheme().mutedForeground} kind="subhead">
      {children}
    </Txt>
  )
}

export function Note({ children }: { children: ReactNode }) {
  return (
    <Txt color={useTheme().mutedForeground} kind="subhead" style={styles.note}>
      {children}
    </Txt>
  )
}

export function Status({ children, tone }: { children: ReactNode; tone?: string }) {
  const theme = useTheme()

  return (
    <View style={styles.status}>
      <StatusDot tone={toneNamed(tone)} />
      <Txt color={toneColor(theme, tone)} kind="subhead">
        {children}
      </Txt>
    </View>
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

  const down = useLive((state) => {
    if (environmentId !== undefined)
      return state.environments.find((each) => each.environmentId === environmentId && each.status !== "connected")

    return state.note === "" ? undefined : state.environments[0]
  })

  if (down === undefined) return null

  const seen = lastAnswer(down.environmentId)
  const old = seen === null ? "" : `Showing what was last seen ${ago(seen, Date.now())}.`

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
        <Txt kind="subhead" style={styles.strong}>
          <Coded>{title}</Coded>
        </Txt>
        {text === undefined || text === "" ? null : (
          <Txt color={theme.mutedForeground} kind="footnote">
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
      <Txt accessibilityRole="header" kind="title3" style={styles.centered}>
        {title}
      </Txt>
      {text === undefined ? null : (
        <Txt color={theme.mutedForeground} kind="subhead" style={styles.centered}>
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
  accessory,
  inset = space.lg,
  bare = false,
  children,
}: {
  title?: string
  footer?: ReactNode
  accessory?: ReactNode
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
          <Txt
            accessibilityRole="header"
            color={theme.mutedForeground}
            kind="subhead"
            style={[styles.fill, styles.medium]}
          >
            {title}
          </Txt>
          {accessory}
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
        <Txt color={theme.mutedForeground} kind="footnote" style={styles.sectionFooter}>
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
  onLongPress,
  label,
  says,
  checked,
  disabled,
  testID,
}: {
  children: ReactNode
  onPress: () => void
  onLongPress?: () => void
  label: string
  says?: readonly (string | undefined)[]
  checked?: boolean
  disabled?: boolean
  testID?: string
}) {
  const theme = useTheme()

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled === true, selected: checked === true }}
      android_ripple={{ color: theme.pressed }}
      aria-valuetext={says?.filter(Boolean).join(", ")}
      disabled={disabled}
      onLongPress={onLongPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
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
  onLongPress,
  label,
  tone,
  chevron,
  checked,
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
  onLongPress?: () => void
  label?: string
  tone?: string
  chevron?: boolean
  checked?: boolean
  disabled?: boolean
  trailing?: ReactNode
  lines?: number
  testID?: string
}) {
  const theme = useTheme()
  const largeText = useLargeText()
  const color = tone === undefined || tone === "tint" ? theme.foreground : toneColor(theme, tone)
  const limit = onPress === undefined || largeText ? undefined : lines

  const value =
    detail === undefined ? null : (
      <Txt
        color={theme.mutedForeground}
        kind={IOS ? "body" : "subhead"}
        numberOfLines={largeText ? undefined : 1}
        style={largeText ? undefined : styles.detail}
      >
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
          <Txt color={theme.mutedForeground} kind="subhead" numberOfLines={limit}>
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
      disabled={disabled}
      label={label ?? title}
      onLongPress={onLongPress}
      onPress={onPress}
      says={label === undefined || label === title ? [subtitle, detail] : undefined}
      testID={testID}
    >
      {content}
    </RowPress>
  )
}

export type ButtonKind = "primary" | "secondary" | "plain" | "destructive"

interface ButtonColors {
  readonly back: ColorValue
  readonly text: ColorValue
}

const buttonColors = (theme: Theme, kind: ButtonKind): ButtonColors => {
  if (kind === "primary") return { back: theme.tint, text: theme.onTint }

  if (kind === "secondary") return { back: theme.tintFill, text: theme.onTintFill }

  if (kind === "destructive") return { back: theme.tones.error.fill, text: theme.destructive }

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
        <Txt color={colors.text} kind={small ? "subhead" : "headline"} style={styles.buttonText}>
          {children}
        </Txt>
      </Pressable>
    </View>
  )
}

export function Ghost({ children, onPress, disabled }: { children: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Button disabled={disabled} kind="plain" onPress={onPress}>
      {children}
    </Button>
  )
}

export function IconButton({
  name,
  label,
  onPress,
  color,
  disabled,
  size = 22,
  testID,
}: {
  name: IconName
  label: string
  onPress: () => void
  color?: ColorValue
  disabled?: boolean
  size?: number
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
      <Icon color={color ?? theme.foreground} name={name} size={size} />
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
        <Txt color={selected ? theme.onTintFill : theme.foreground} kind="subhead" numberOfLines={1}>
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
  secret,
  placeholder,
  multiline,
  url,
  prose,
  autoFocus,
  onFocus,
  testID,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  secret?: boolean
  placeholder?: string
  multiline?: boolean
  url?: boolean
  prose?: boolean
  autoFocus?: boolean
  onFocus?: () => void
  testID?: string
}) {
  const theme = useTheme()
  const own = useOwnText(value, onChange)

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
      onFocus={onFocus}
      placeholder={placeholder ?? label}
      placeholderTextColor={theme.faint}
      secureTextEntry={secret}
      selectionColor={IOS ? undefined : theme.tint}
      style={[styles.input, type.body, multiline ? styles.inputTall : null, { color: theme.foreground }]}
      testID={testID}
      textContentType={secret ? "password" : url ? "URL" : "none"}
      {...own}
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

export function Row({ children }: { children: ReactNode }) {
  return <View style={styles.inline}>{children}</View>
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  strong: { fontWeight: "600" },
  medium: { fontWeight: "500" },
  centered: { textAlign: "center" },
  code: { fontFamily: type.mono.fontFamily },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.55 },
  screen: {
    width: "100%",
    maxWidth: READABLE_WIDTH,
    alignSelf: "center",
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.xl,
  },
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
    minHeight: 56,
    paddingLeft: space.lg,
    paddingRight: 20,
  },
  note: { textAlign: "center", paddingHorizontal: space.lg, paddingVertical: space.xl },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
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
  buttonText: { flexShrink: 1, textAlign: "center", fontWeight: "600" },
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
  inline: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    flexWrap: "wrap",
  },
})
