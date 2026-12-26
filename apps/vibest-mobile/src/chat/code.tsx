import type { ReactNode } from "react"
import { StyleSheet, View } from "react-native"

import { space, useTheme } from "../theme.ts"
import { Txt } from "../ui.tsx"
import { CopyButton } from "./copy.tsx"
import { Sideways } from "./sideways.tsx"

export function CodeCard({
  title,
  copies,
  wraps = false,
  children,
}: {
  title: string
  copies: string
  wraps?: boolean
  children: ReactNode
}) {
  const theme = useTheme()

  return (
    <View style={[styles.card, { backgroundColor: theme.fill }]}>
      <View style={styles.head}>
        <Txt color={theme.mutedForeground} ellipsizeMode="head" kind="caption" numberOfLines={1} style={styles.title}>
          {title}
        </Txt>
        <CopyButton label="Copy" text={copies} />
      </View>
      {wraps ? <View style={styles.body}>{children}</View> : <Sideways style={styles.body}>{children}</Sideways>}
    </View>
  )
}

export function CodeBlock({ code, language, wraps }: { code: string; language: string; wraps?: boolean }) {
  return (
    <CodeCard copies={code} title={language === "" ? "Text" : language} wraps={wraps}>
      <Txt kind="mono" selectable>
        {code}
      </Txt>
    </CodeCard>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderCurve: "continuous", overflow: "hidden" },
  head: { flexDirection: "row", alignItems: "center", paddingLeft: space.md, minHeight: 40 },
  title: { flex: 1 },
  body: { paddingHorizontal: space.md, paddingBottom: space.md, minWidth: "100%" },
})
