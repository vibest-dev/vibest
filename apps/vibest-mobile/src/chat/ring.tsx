import type { Fill } from "@vibest/app-api/chat"
import { Pressable, StyleSheet } from "react-native"
import Svg, { Circle } from "react-native-svg"

import { type Theme, useTheme } from "../theme.ts"
import { Txt } from "../ui.tsx"

const NEARLY = 70

const FULL = 90

const SIZE = 20

const WIDTH = 2.5

const RADIUS = (SIZE - WIDTH) / 2

const AROUND = 2 * Math.PI * RADIUS

export const fillColor = (percent: number, theme: Theme) => {
  if (percent >= FULL) return theme.destructive

  return percent >= NEARLY ? theme.warning : theme.mutedForeground
}

export function ContextRing({ fill: { percent }, onPress }: { fill: Fill; onPress: () => void }) {
  const theme = useTheme()
  const color = fillColor(percent, theme)

  return (
    <Pressable
      accessibilityLabel={`Context ${percent} percent full`}
      accessibilityRole="button"
      hitSlop={{ top: 0, bottom: 0, left: 6, right: 6 }}
      onPress={onPress}
      style={styles.ring}
    >
      {percent < NEARLY ? null : (
        <Txt color={color} kind="caption" maxFontSizeMultiplier={1.4} style={styles.number}>
          {percent} %
        </Txt>
      )}
      <Svg height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE}>
        <Circle cx={SIZE / 2} cy={SIZE / 2} fill="none" r={RADIUS} stroke={theme.separator} strokeWidth={WIDTH} />
        <Circle
          cx={SIZE / 2}
          cy={SIZE / 2}
          fill="none"
          r={RADIUS}
          stroke={color}
          strokeDasharray={[AROUND * (percent / 100), AROUND]}
          strokeLinecap="round"
          strokeWidth={WIDTH}
          transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
        />
      </Svg>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  ring: {
    minHeight: 44,
    paddingHorizontal: 6,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  number: { fontVariant: ["tabular-nums"] },
})
