import type { AgentStatus } from "@vibest/schema/session"
import { projectMark } from "@vibest/state/project-mark"
import { memo, type ReactNode, useEffect } from "react"
import { type ColorValue, StyleSheet, Text, View } from "react-native"
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated"
import { type JsxAST, parse, SvgAst } from "react-native-svg"

import { HARNESSES, thingForFile, type ThingIcon, type ThingId, THINGS } from "./icons.ts"
import { radius, type ToneName, type, useTheme } from "./theme.ts"

const HEIGHT = 0.8
const CORNER = 0.2
const GLYPH = 0.55

export const TILE_SM = 20
export const TILE_LG = 40

const BLACK_CARDS = new Set(["#000000", "#1c1d21"])

const inkOn = (thing: ThingIcon, dark: boolean): string => (dark && BLACK_CARDS.has(thing.tile) ? "#000000" : thing.ink)

const HARNESS_INDEX = new Map<string, ThingId>()

for (const id of HARNESSES) {
  const entry: ThingIcon = THINGS[id]

  HARNESS_INDEX.set(id.toLowerCase(), id)

  for (const command of entry.commands ?? []) HARNESS_INDEX.set(command.toLowerCase(), id)
}

export const harnessThingId = (harness: string): ThingId => HARNESS_INDEX.get(harness.trim().toLowerCase()) ?? "agent"

export const harnessName = (harness: string): string => {
  const id = HARNESS_INDEX.get(harness.trim().toLowerCase())

  return id === undefined ? harness : THINGS[id].label
}

const TONES: Readonly<Record<AgentStatus, ToneName>> = {
  blocked: "needs-you",
  error: "error",
  done: "done",
  working: "working",
  idle: "idle",
  unknown: "idle",
}

export const toneOf = (status: AgentStatus): ToneName => TONES[status]

const PARSED = new Map<string, JsxAST | null>()

const parsedMark = (id: ThingId, ink: string): JsxAST | null => {
  const key = `${id} ${ink}`

  if (PARSED.has(key)) return PARSED.get(key) ?? null

  const thing: ThingIcon = THINGS[id]
  const ast = parse(thing.svg.replaceAll("currentColor", ink))

  PARSED.set(key, ast)

  return ast
}

function Tile({ size, color, children }: { size: number; color: string; children: ReactNode }) {
  const theme = useTheme()
  const corner = Math.round(size * CORNER)
  const borderColor = theme.dark ? "rgba(0,0,0,0.6)" : "rgba(0,0,0,0.22)"
  const backgroundColor = theme.dark && BLACK_CARDS.has(color) ? "#ebe9e7" : color
  const height = size * HEIGHT

  return (
    <View style={[styles.tile, { width: size, height, backgroundColor, borderRadius: corner, borderColor }]}>
      {children}
      <View
        pointerEvents="none"
        style={[
          styles.sheen,
          {
            height: height / 2,
            borderTopLeftRadius: Math.max(0, corner - 1),
            borderTopRightRadius: Math.max(0, corner - 1),
          },
        ]}
      />
    </View>
  )
}

export const ThingTile = memo(function ThingTile({ id, size = TILE_SM }: { id: ThingId; size?: number }) {
  const thing: ThingIcon = THINGS[id]
  const ink = inkOn(thing, useTheme().dark)
  const side = thing.full ? size * HEIGHT : Math.round(size * GLYPH)

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`tile-${id}`}>
      <Tile color={thing.tile} size={size}>
        <SvgAst ast={parsedMark(id, ink)} override={{ color: ink, height: side, width: side }} />
      </Tile>
    </View>
  )
})

export function FileTile({ path, size = TILE_SM }: { path: string; size?: number }) {
  return <ThingTile id={thingForFile(path)} size={size} />
}

export function HarnessIcon({ harness, size = TILE_LG, tone }: { harness: string; size?: number; tone?: ToneName }) {
  const theme = useTheme()
  const compact = size <= TILE_SM
  const dot = compact ? 6 : 9
  const badge = compact ? 8 : 15

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <ThingTile id={harnessThingId(harness)} size={size} />
      {tone === undefined || tone === "idle" ? null : (
        <View
          style={[
            styles.corner,
            {
              backgroundColor: theme.card,
              width: badge,
              height: badge,
              borderRadius: badge / 2,
            },
          ]}
        >
          <StatusDot size={dot} tone={tone} />
        </View>
      )}
    </View>
  )
}

export function ProjectMark({ name, size = TILE_LG }: { name: string; size?: number }) {
  const mark = projectMark(name)

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Tile color={mark.color} size={size}>
        <Text allowFontScaling={false} style={[styles.mark, { fontSize: size * 0.425 }]}>
          {mark.text}
        </Text>
      </Tile>
    </View>
  )
}

function Pulse({ color, size }: { color: ColorValue; size: number }) {
  const still = useReducedMotion()
  const at = useSharedValue(0)

  useEffect(() => {
    if (!still) at.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.out(Easing.quad) }), -1)
  }, [at, still])

  const ring = useAnimatedStyle(() => ({
    opacity: 0.45 * (1 - at.value),
    transform: [{ scale: 1 + at.value * 1.4 }],
  }))

  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: color, borderRadius: size / 2, width: size, height: size },
        ring,
      ]}
    />
  )
}

export function StatusDot({ tone, size = 8 }: { tone: ToneName; size?: number }) {
  const { mark } = useTheme().tones[tone]

  return (
    <View style={{ width: size, height: size }}>
      {tone === "working" ? <Pulse color={mark} size={size} /> : null}
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: mark }} />
    </View>
  )
}

export function StatusPill({ tone, children }: { tone: ToneName; children: string }) {
  const { text, fill } = useTheme().tones[tone]

  return (
    <View style={[styles.pill, { backgroundColor: fill }]}>
      <Text maxFontSizeMultiplier={1.6} numberOfLines={1} style={[type.group, { color: text }]}>
        {children}
      </Text>
    </View>
  )
}

export function Logo({ size = TILE_LG }: { size?: number }) {
  return <ThingTile id="vibest" size={size} />
}

const styles = StyleSheet.create({
  tile: {
    alignItems: "center",
    justifyContent: "center",
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    flexShrink: 0,
  },
  sheen: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  corner: {
    position: "absolute",
    right: -4,
    bottom: -4,
    alignItems: "center",
    justifyContent: "center",
  },
  mark: { color: "#ffffff", fontWeight: "600", letterSpacing: -0.2 },
  pill: { borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3, flexShrink: 0 },
})
