import type { AgentStatus } from "@vibest/schema/session"
import { projectMark } from "@vibest/state/project-mark"
import { type ReactNode, useEffect } from "react"
import { type ColorValue, StyleSheet, Text, View } from "react-native"
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated"
import Svg, { Path, Rect } from "react-native-svg"

import { radius, type ToneName, type, useTheme } from "./theme.ts"

interface Glyph {
  readonly box: string
  readonly paths: readonly string[]
  readonly color?: string
  readonly evenOdd?: boolean
}

const GLYPHS = new Map<string, Glyph>([
  [
    "claude",
    {
      box: "0 0 24 24",
      color: "#d97757",
      evenOdd: true,
      paths: [
        "M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z",
      ],
    },
  ],
  ["opencode", { box: "0 0 24 24", evenOdd: true, paths: ["M16 6H8v12h8V6zm4 16H4V2h16v20z"] }],
  [
    "pi",
    {
      box: "165.29 165.29 469.43 469.43",
      evenOdd: true,
      paths: [
        "M165.29 165.29H517.36V400H400V517.36H282.65V634.72H165.29ZM282.65 282.65V400H400V282.65Z",
        "M517.36 400H634.72V634.72H517.36Z",
      ],
    },
  ],
  [
    "grok",
    {
      box: "0 0 24 24",
      evenOdd: true,
      paths: [
        "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815",
      ],
    },
  ],
  [
    "agy",
    {
      box: "0 0 24 24",
      color: "#4285f4",
      paths: [
        "M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z",
      ],
    },
  ],
])

const HARNESS_NAMES = new Map([
  ["claude", "Claude Code"],
  ["opencode", "OpenCode"],
  ["pi", "Pi"],
  ["grok", "Grok Build"],
  ["agy", "Antigravity"],
])

export const harnessName = (harness: string): string => HARNESS_NAMES.get(harness) ?? harness

const TONES: Readonly<Record<AgentStatus, ToneName>> = {
  blocked: "needs-you",
  error: "error",
  done: "done",
  working: "working",
  idle: "idle",
  unknown: "idle",
}

export const toneOf = (status: AgentStatus): ToneName => TONES[status]

export function HarnessGlyph({ harness, size = 18, color }: { harness: string; size?: number; color?: ColorValue }) {
  const theme = useTheme()
  const glyph = GLYPHS.get(harness)

  if (glyph === undefined) {
    const stroke = color ?? theme.foreground

    return (
      <Svg height={size} viewBox="0 0 24 24" width={size}>
        <Rect fill="none" height={12} rx={2} stroke={stroke} strokeWidth={2} width={16} x={4} y={8} />
        <Path
          d="M12 8V4H8M2 14h2M20 14h2M15 13v2M9 13v2"
          fill="none"
          stroke={stroke}
          strokeLinecap="round"
          strokeWidth={2}
        />
      </Svg>
    )
  }

  return (
    <Svg height={size} viewBox={glyph.box} width={size}>
      {glyph.paths.map((d) => (
        <Path
          d={d}
          fill={color ?? glyph.color ?? theme.foreground}
          fillRule={glyph.evenOdd === true ? "evenodd" : "nonzero"}
          key={d}
        />
      ))}
    </Svg>
  )
}

function Tile({ size, color, children }: { size: number; color: ColorValue; children: ReactNode }) {
  return (
    <View
      style={[
        styles.tile,
        { width: size, height: size, backgroundColor: color, borderRadius: radius.tile * (size / 36) },
      ]}
    >
      {children}
    </View>
  )
}

export function HarnessIcon({ harness, size = 36, tone }: { harness: string; size?: number; tone?: ToneName }) {
  const theme = useTheme()

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Tile color={theme.fill} size={size}>
        <HarnessGlyph harness={harness} size={Math.round(size * 0.52)} />
      </Tile>
      {tone === undefined || tone === "idle" ? null : (
        <View style={[styles.corner, { backgroundColor: theme.card }]}>
          <StatusDot size={9} tone={tone} />
        </View>
      )}
    </View>
  )
}

export function ProjectMark({ name, size = 36 }: { name: string; size?: number }) {
  const mark = projectMark(name)

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Tile color={mark.fill} size={size}>
        <Text allowFontScaling={false} style={[styles.mark, { color: mark.color, fontSize: size * 0.38 }]}>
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
      <Text maxFontSizeMultiplier={1.6} numberOfLines={1} style={[type.caption, styles.pillText, { color: text }]}>
        {children}
      </Text>
    </View>
  )
}

export function Logo({ size = 56 }: { size?: number }) {
  return (
    <Svg height={size} viewBox="0 0 8 8" width={size}>
      <Rect fill="#000000" height={8} rx={1.9} width={8} />
      <Path d="M1 1.5h2v2h2v-2h2v2H6v2H5v1H3v-1H2v-2H1z" fill="#ffffff" />
    </Svg>
  )
}

const styles = StyleSheet.create({
  tile: { alignItems: "center", justifyContent: "center", borderCurve: "continuous" },
  corner: {
    position: "absolute",
    right: -4,
    bottom: -4,
    width: 15,
    height: 15,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  mark: { fontWeight: "700", letterSpacing: -0.2 },
  pill: { borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3, flexShrink: 0 },
  pillText: { fontWeight: "600" },
})
