import { useLive } from "@vibest/app-api/context"
import { helpersAtWork, helpersOf, isMain, type OpenTodo } from "@vibest/app-api/progress"
import type { VibestSession } from "@vibest/state/vibest-model"
import { Pressable, StyleSheet, Text, View } from "react-native"

import { Icon, ICONS } from "../icon.tsx"
import { IOS } from "../platform.ts"
import { space, useTheme } from "../theme.ts"
import { tap, Txt } from "../ui.tsx"
import { Surface } from "./surface.tsx"

export function Progress({
  agent,
  todo,
  onPress,
}: {
  agent: VibestSession
  todo: OpenTodo | null
  onPress: () => void
}) {
  const theme = useTheme()
  const sessions = useLive((state) => state.sessions)
  const helpers = helpersAtWork(helpersOf(sessions, agent))

  if (!isMain(sessions, agent) || (helpers === null && todo === null)) return null

  const said = [helpers?.all, helpers?.working, helpers?.needs, todo?.words, todo?.done].filter(Boolean).join(", ")

  return (
    <Surface>
      <Pressable
        accessibilityHint="Opens the details of this agent"
        accessibilityLabel={said}
        accessibilityRole="button"
        android_ripple={{ color: theme.pressed }}
        onPress={() => {
          tap()
          onPress()
        }}
        style={({ pressed }) => [styles.line, pressed && IOS ? styles.pressed : null]}
        testID="progress"
      >
        <View style={styles.words}>
          {helpers === null ? null : (
            <Txt color={theme.mutedForeground} kind="footnote">
              {[helpers.all, helpers.working].filter(Boolean).join(" · ")}
              {helpers.needs === null ? null : (
                <Text>
                  {" · "}
                  <Text style={{ color: theme.tones["needs-you"].text }}>{helpers.needs}</Text>
                </Text>
              )}
            </Txt>
          )}
          {todo === null ? null : (
            <View style={styles.todo}>
              <Txt color={theme.mutedForeground} kind="footnote" numberOfLines={1} style={styles.current}>
                {todo.words}
              </Txt>
              <Txt color={theme.mutedForeground} kind="footnote">
                {` · ${todo.done}`}
              </Txt>
            </View>
          )}
        </View>
        <Icon color={theme.faint} name={ICONS.chevron} size={13} />
      </Pressable>
    </Surface>
  )
}

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: 44,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  pressed: { opacity: 0.55 },
  words: { flex: 1, gap: 2 },
  todo: { flexDirection: "row" },
  current: { flexShrink: 1 },
})
